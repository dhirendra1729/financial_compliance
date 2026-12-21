package com.kfs.security;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Fail-closed PostgreSQL RLS DataSource wrapper.
 *
 * Every runtime connection checked out from HikariCP is immediately downgraded via
 * SET ROLE kfs_app_user (NOBYPASSRLS) and bound to the thread's verified TenantContext
 * (app.tenant_id, app.role). When no TenantContext is bound, app.tenant_id and app.role
 * are explicitly RESET so non-tenant health probes (SELECT 1) work while any query on an
 * RLS-protected table fails closed (0 rows / policy rejection).
 *
 * Before returning the physical connection to HikariCP on close(), RESET ROLE and RESET
 * app.tenant_id/app.role are always executed to guarantee zero cross-tenant pool leakage.
 */
public class TenantRlsDataSource extends DelegatingDataSource {

    private static final Logger log = LoggerFactory.getLogger(TenantRlsDataSource.class);

    public TenantRlsDataSource(DataSource targetDataSource) {
        super(targetDataSource);
    }

    @Override
    public Connection getConnection() throws SQLException {
        Connection physical = obtainTargetDataSource().getConnection();
        return bindTenantSession(physical);
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        Connection physical = obtainTargetDataSource().getConnection(username, password);
        return bindTenantSession(physical);
    }

    private Connection bindTenantSession(Connection physical) throws SQLException {
        TenantContext.TenantScope scope = TenantContext.current();
        try {
            try (Statement st = physical.createStatement()) {
                st.execute("SET ROLE kfs_app_user");
            }
            if (scope != null && scope.tenantId() != null && !scope.tenantId().isBlank()) {
                try (PreparedStatement ps = physical.prepareStatement(
                        "SELECT set_config('app.tenant_id', ?, false), set_config('app.role', ?, false)")) {
                    ps.setString(1, scope.tenantId());
                    ps.setString(2, scope.role() != null ? scope.role() : "");
                    ps.execute();
                }
            } else {
                try (Statement st = physical.createStatement()) {
                    st.execute("RESET app.tenant_id; RESET app.role;");
                }
            }
        } catch (SQLException | RuntimeException ex) {
            try {
                if (!physical.isClosed()) {
                    try (Statement st = physical.createStatement()) {
                        st.execute("RESET ROLE; RESET app.tenant_id; RESET app.role;");
                    } catch (SQLException resetEx) {
                        ex.addSuppressed(resetEx);
                        try {
                            physical.abort(Runnable::run);
                        } catch (Exception abortEx) {
                            ex.addSuppressed(abortEx);
                        }
                    }
                }
            } catch (SQLException checkEx) {
                ex.addSuppressed(checkEx);
            } finally {
                try {
                    physical.close();
                } catch (SQLException closeEx) {
                    ex.addSuppressed(closeEx);
                }
            }
            throw ex;
        }

        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                new TenantResetConnectionHandler(physical)
        );
    }

    private static final class TenantResetConnectionHandler implements InvocationHandler {

        private final Connection physical;
        private boolean closed = false;

        private TenantResetConnectionHandler(Connection physical) {
            this.physical = physical;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            String name = method.getName();
            if ("equals".equals(name) && method.getParameterCount() == 1) {
                return proxy == args[0];
            }
            if ("hashCode".equals(name) && method.getParameterCount() == 0) {
                return System.identityHashCode(proxy);
            }
            if ("toString".equals(name) && method.getParameterCount() == 0) {
                return "TenantRlsConnectionProxy[" + physical + "]";
            }
            if ("unwrap".equals(name) && method.getParameterCount() == 1) {
                Class<?> iface = (Class<?>) args[0];
                if (iface.isInstance(proxy)) {
                    return proxy;
                }
                return physical.unwrap(iface);
            }
            if ("isWrapperFor".equals(name) && method.getParameterCount() == 1) {
                Class<?> iface = (Class<?>) args[0];
                return iface.isInstance(proxy) || physical.isWrapperFor(iface);
            }
            if ("close".equals(name) && method.getParameterCount() == 0) {
                if (!closed) {
                    closed = true;
                    resetAndClose();
                }
                return null;
            }
            if ("isClosed".equals(name) && method.getParameterCount() == 0) {
                return closed || physical.isClosed();
            }
            try {
                return method.invoke(physical, args);
            } catch (InvocationTargetException ex) {
                throw ex.getTargetException();
            }
        }

        private void resetAndClose() throws SQLException {
            try {
                if (!physical.isClosed()) {
                    if (!physical.getAutoCommit()) {
                        try {
                            physical.rollback();
                        } catch (SQLException ignored) {
                            // Best-effort cleanup of uncommitted transaction before resetting role
                        }
                        try {
                            physical.setAutoCommit(true);
                        } catch (SQLException ignored) {
                            // Handled below if session is broken
                        }
                    }
                    try (Statement st = physical.createStatement()) {
                        st.execute("RESET ROLE; RESET app.tenant_id; RESET app.role;");
                    }
                }
            } catch (SQLException resetEx) {
                log.warn("Failed to reset PG tenant session state before pool return; aborting connection: {}",
                        resetEx.getMessage());
                try {
                    physical.abort(Runnable::run);
                } catch (Exception ignored) {
                    // Best-effort eviction of dirty connection
                }
            } finally {
                physical.close();
            }
        }
    }
}
