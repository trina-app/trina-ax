- Linux servers: commands the AI runs in the dev environment (`box_shell`) now run as a separate system account,
  `axrun`, with no access to the database, secrets or settings, even if a command got out of its sandbox. Installs and
  updates set this up on their own; nothing to do.
