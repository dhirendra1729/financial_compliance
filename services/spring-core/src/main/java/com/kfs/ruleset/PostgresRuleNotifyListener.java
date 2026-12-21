package com.kfs.ruleset;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.sql.Connection;
import java.sql.Statement;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.sql.DataSource;
import org.postgresql.PGConnection;
import org.postgresql.PGNotification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.stereotype.Component;

/**
 * Listens on PostgreSQL channel 'rule_version_activated' and invalidates Caffeine cache.
 * Commits LISTEN prior to initial snapshot read per PostgreSQL LISTEN/NOTIFY docs (EV-624).
 */
@Component
public class PostgresRuleNotifyListener {

    private static final Logger log = LoggerFactory.getLogger(PostgresRuleNotifyListener.class);

    private final DataSource dataSource;
    private final RuleCacheService cacheService;
    private final boolean enabled;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private Thread listenerThread;

    public PostgresRuleNotifyListener(
            DataSource dataSource,
            RuleCacheService cacheService,
            @Value("${kfs.engine.notify-listener-enabled:true}") boolean enabled
    ) {
        // LISTEN/NOTIFY does not access tenant tables; use underlying raw pool to avoid holding an RLS-bound session.
        this.dataSource = (dataSource instanceof DelegatingDataSource dds && dds.getTargetDataSource() != null)
                ? dds.getTargetDataSource()
                : dataSource;
        this.cacheService = cacheService;
        this.enabled = enabled;
    }

    @PostConstruct
    public void start() {
        if (!enabled) {
            return;
        }
        running.set(true);
        listenerThread = Thread.ofVirtual().name("pg-rule-notify-listener").start(this::listenLoop);
    }

    @PreDestroy
    public void stop() {
        running.set(false);
        if (listenerThread != null) {
            listenerThread.interrupt();
        }
    }

    private void listenLoop() {
        while (running.get()) {
            try (Connection conn = dataSource.getConnection()) {
                conn.setAutoCommit(true);
                try (Statement stmt = conn.createStatement()) {
                    stmt.execute("LISTEN rule_version_activated");
                }
                // Evict stale snapshot after LISTEN is committed (EV-624)
                cacheService.invalidateAll();
                PGConnection pgConn = conn.unwrap(PGConnection.class);
                while (running.get() && !Thread.currentThread().isInterrupted()) {
                    PGNotification[] notifications = pgConn.getNotifications(1000);
                    if (notifications != null && notifications.length > 0) {
                        for (PGNotification n : notifications) {
                            log.info("Received rule activation notification for rule_id={}", n.getParameter());
                        }
                        cacheService.invalidateAll();
                    }
                }
            } catch (Exception ex) {
                if (running.get()) {
                    log.warn("PostgreSQL LISTEN loop reconnecting after error: {}", ex.getMessage());
                    try {
                        Thread.sleep(2000);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            }
        }
    }
}
