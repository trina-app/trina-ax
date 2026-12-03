- Desktop terminal: git reads the AI runs without asking are now limited to one repository inside the project folder.
  A folder with a nested repository, a submodule, or a repository that points to files elsewhere on the computer now
  asks first, and such runs never start a program the repository names.
- Desktop terminal: an "Always allow" rule for `npx <tool> *` or `bunx <tool> *` now applies only while the tool is
  installed in the folder, so it never downloads a package by that name. `nohup ...` is no longer treated as a read.
