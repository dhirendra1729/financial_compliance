package com.kfs.customers;

import com.kfs.security.TenantContext;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Tenant-scoped TTL purge worker for {@code customers.mapping_quarantine_rows}.
 * Executes strictly under {@link TenantContext} + {@code PROPAGATION_REQUIRES_NEW}
 * so PG18 FORCE ROW LEVEL SECURITY isolates every DELETE to the active tenant.
 */
@Service
public class QuarantinePurgeService {

    private static final Logger log = LoggerFactory.getLogger(QuarantinePurgeService.class);

    private final CustomerMappingRepository repository;
    private final TransactionTemplate txTemplate;
    private final boolean purgeEnabled;
    private final List<String> purgeTenants;

    @Autowired
    public QuarantinePurgeService(
            CustomerMappingRepository repository,
            ObjectProvider<PlatformTransactionManager> txManagerProvider,
            @Value("${kfs.quarantine.purge-enabled:false}") boolean purgeEnabled,
            @Value("${kfs.quarantine.purge-tenants:}") String purgeTenantsCsv
    ) {
        this.repository = repository;
        PlatformTransactionManager txManager = txManagerProvider != null ? txManagerProvider.getIfAvailable() : null;
        if (txManager != null) {
            this.txTemplate = new TransactionTemplate(txManager);
            this.txTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        } else {
            this.txTemplate = null;
        }
        this.purgeEnabled = purgeEnabled;
        this.purgeTenants = parseTenants(purgeTenantsCsv);
    }

    @Scheduled(fixedDelayString = "${kfs.quarantine.purge-interval-ms:3600000}")
    public void scheduledPurge() {
        if (!purgeEnabled || purgeTenants.isEmpty()) {
            return;
        }
        Instant now = Instant.now();
        for (String tenantId : purgeTenants) {
            try {
                int deleted = purgeExpiredForTenant(tenantId, now);
                if (deleted > 0) {
                    log.info("quarantine_purge tenant={} deleted={}", tenantId, deleted);
                }
            } catch (Exception ex) {
                log.warn("quarantine_purge failed for tenant={}: {}", tenantId, ex.getMessage());
            }
        }
    }

    public int purgeExpiredForTenant(String tenantId) {
        return purgeExpiredForTenant(tenantId, Instant.now());
    }

    public int purgeExpiredForTenant(String tenantId, Instant nowUtc) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        String cleanTenant = tenantId.trim();
        Instant cutoff = nowUtc != null ? nowUtc : Instant.now();
        return TenantContext.runAs(
                cleanTenant,
                "ADMIN",
                "quarantine-purge-worker",
                () -> inTransaction(() -> repository.deleteExpiredQuarantineRows(cleanTenant, cutoff))
        );
    }

    private <T> T inTransaction(Supplier<T> action) {
        if (txTemplate == null) {
            return action.get();
        }
        return txTemplate.execute(status -> action.get());
    }

    private static List<String> parseTenants(String csv) {
        if (csv == null || csv.isBlank()) {
            return List.of();
        }
        return Arrays.stream(csv.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .distinct()
                .toList();
    }
}
