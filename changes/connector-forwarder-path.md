- Programs on the team server, previews and a shared chat's dev server now start on a Linux server whose dev
  environment runs commands as their own account. Before, they failed with "the program could not start". When the
  server itself cannot run them, the message now says that it is the server's setup, not the command.
