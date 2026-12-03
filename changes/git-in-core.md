- git is now installed on every Linux team server, also with `install-linux.sh --minimal` and in the Docker image.
  Project folder sync keeps its history in it. This makes the release a root update: `mycel-update.timer` or
  `sudo mycel-ctl update` installs it. The Mac installers look for Apple's Command Line Tools: the team server
  installer tries to install them (at most 20 minutes), and the office Mac installer only tells you to run
  `xcode-select --install`. Without them, project sync stays off and everything else works.
