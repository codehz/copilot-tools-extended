# Change Log

## [0.0.1]

- Initial release
- Add `#delete_file` language model tool for deleting workspace files/directories via `workspace.fs` (trash when supported)
- Add `#overwrite_file` language model tool for creating or fully overwriting workspace files via `workspace.fs.writeFile` (fallback when patch-style edits fail)