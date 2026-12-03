- Every Linux team server now gets git, also with `--minimal`, in the Docker image and on Windows (WSL). Project
  folder sync keeps its history in it. This makes the release a root update: `mycel-update.timer` or
  `sudo mycel-ctl update` installs it. The Mac installers look for Apple's Command Line Tools: the team server
  installer tries to install them (at most 20 minutes), and the office Mac installer only tells you to run
  `xcode-select --install`. Without them, project sync stays off and everything else works.
