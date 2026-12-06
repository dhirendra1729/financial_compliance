DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kfs_rag_user') THEN
        CREATE ROLE kfs_rag_user NOLOGIN NOBYPASSRLS;
    END IF;
END $$;

GRANT USAGE ON SCHEMA rag TO kfs_rag_user;
GRANT SELECT, INSERT, UPDATE ON rag.knowledge_chunks TO kfs_rag_user;

