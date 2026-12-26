# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-25

### Added

- A button on each card that copies its link.
- The installed version and a link to the source code, in the sign-in dialog and in Settings.
- Installation steps for Ardia, and how to update the extension.

### Changed

- The note is folded in the form until you open it, and open when the bookmark already has one. The save window is shorter.

## [1.0.0] - 2026-12-25

First public release.

### Added

- Library with a masonry or list view, newest first, full-text search that ignores accents, and filters by tag.
- Saving by pasting a link: the title, the cover and the tags are filled in, and links already saved are recognized.
- Archive for bookmarks that should leave the library without being deleted, and deletion by press and hold.
- Covers stored in R2, taken from the page, a screenshot or the site's icon.
- Tag suggestions with Workers AI, or from the library when AI is not available, and a tool to shorten the tag list without losing anything.
- Extension for Chromium browsers, bookmarklet, and an installable PWA that receives links from Android's Share menu.
- Sign-in with Google for a list of allowed emails, or with a password.
- Northern lights in WebGL behind the sign-in dialog.
- Import from mymind's `cards.csv`, and a JSON backup that can be restored.
- Light and dark themes with five accent colors, and motion that respects the reduced motion setting.

[Unreleased]: https://github.com/juanbrujo/bookymarky/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/juanbrujo/bookymarky/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/juanbrujo/bookymarky/releases/tag/v1.0.0
