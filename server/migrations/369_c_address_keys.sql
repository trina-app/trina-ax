-- min_compatible_reader: 10
-- A key inside a connection's address (a query value or a path token) is sealed like any other key
-- (docs/decisions/20261129-key-in-address-sealed.md): the address keeps a mark (••••) where the key was, and the key
-- parts are sealed for the connection here. Existing addresses are split by the server at start (the sealing needs
-- the key box), so this only adds the columns. Reader level 10: an older build reads an address with its marks as the
-- address and calls it so; it must not run on a database that holds one (restore the backup made before the update).
ALTER TABLE integrations ADD COLUMN url_secret_enc TEXT;
ALTER TABLE integrations ADD COLUMN url_key_version INTEGER NOT NULL DEFAULT 1;
