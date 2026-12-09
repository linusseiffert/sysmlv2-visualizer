# Third-party notices

The source code in this repository is licensed under GPL-3.0-or-later with an additional
permission for combining it with the EPL-licensed SysML v2 Pilot Implementation (see `LICENSE`
and `NOTICE`). The following
third-party components are **not** part of the repository. They are downloaded at build time
and included in the built frontend (`frontend/dist`) and in the Docker image, each under its own license.

## Backend (Docker image: `/app/vendor`)

| Component | License | Source |
|---|---|---|
| OMG SysML v2 Pilot Implementation (Jupyter kernel release, includes the SysML v2 standard library) | EPL-2.0 | https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation |

The pilot jar is a fat jar and also contains its own dependencies, among others Eclipse
Xtext and EMF (EPL-2.0 / EPL-1.0), Google Guice and Gson (Apache-2.0), and ANTLR (BSD). The
pilot license is shipped in the image as `/app/vendor/PILOT-LICENSE`. The corresponding
source code is available at the URL above (release tag `2026-09.1` by default).

## Server-side export (Docker image: `/usr/local/bin/node`, `/app/render`)

| Component | License | Source |
|---|---|---|
| Node.js (binary from the official `node` Docker image, with its bundled dependencies such as V8, libuv, OpenSSL, ICU) | MIT, with the licenses of the bundled dependencies listed in its `LICENSE` file | https://github.com/nodejs/node |
| libatomic (GCC runtime library, from the same image) | GPL-3.0 with the GCC Runtime Library Exception | https://gcc.gnu.org |
| elkjs (also used by the export script) | as below | https://github.com/kieler/elkjs |

## Frontend (bundled into `frontend/dist`)

| Component | License | Source |
|---|---|---|
| elkjs (Eclipse Layout Kernel) | GPL-3.0-or-later (chosen from "EPL-2.0 OR GPL-3.0-or-later") | https://github.com/kieler/elkjs |
| Monaco Editor | MIT | https://github.com/microsoft/monaco-editor |
| React, React DOM | MIT | https://github.com/facebook/react |

elkjs is used unmodified. Its source code is available at the URL above.

## Trademarks

SysML and OMG are trademarks of the Object Management Group, Inc. This project is an
independent tool and is not affiliated with or endorsed by the OMG.
