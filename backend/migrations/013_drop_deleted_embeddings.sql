-- 013_drop_deleted_embeddings.sql: a deleted memory keeps its audit record, not its vector.
--
-- The delete dialog has always said the embedding is dropped, and until now nothing did
-- it. New deletions clear it in the same statement; this clears the ones made before.

update memory_items set embedding = null where deleted_at is not null and embedding is not null;
