- Folder sync on Linux (or any disk that tells capital letters apart): two files whose names differ only in capital
  letters, such as `Foo.txt` and `foo.txt`, no longer stop the whole folder's sync. One is shared, the other stays on
  this computer and the pane names it with a plain line ("Rename one to share it"). A teammate's case-only rename
  still arrives, and your own file under the other spelling is never written over.
- Folder sync: a file whose name came in decomposed form (Korean names copied from a macOS zip, for example) is sent
  once. It was sent again at every sync, adding a history point each time.
