-- min_compatible_reader: 1
-- A key inside a connection's address (a query value or a path token) is sealed like any other key
-- (docs/decisions/20261129-key-in-address-sealed.md): the address keeps a mark (••••) where the key was, and the key
-- parts are sealed for the connection here. Existing addresses are split by the server at start (the sealing needs
-- the key box), so this only adds the columns. The sealed value names the address it belongs to (the marked one): an
-- older build that keeps running calls the marked address and fails, and one that edits it to another address leaves a
-- seal the new build does not use for it (service.ts realUrl). So no reader level: an older build still opens the database.
ALTER TABLE integrations ADD COLUMN url_secret_enc TEXT;
ALTER TABLE integrations ADD COLUMN url_key_version INTEGER NOT NULL DEFAULT 1;
