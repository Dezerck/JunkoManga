# JunkoManga — third-party notices

JunkoManga's own code is provided by its author. It bundles or downloads the components below; each keeps its own license.

## Bundled with the app

| Component | License | Notes |
|---|---|---|
| npm packages (React, better-sqlite3, kuromoji, wanakana, adm-zip, …) | MIT / Apache-2.0 / ISC / BSD (per package) | Full texts in `THIRD_PARTY_LICENSES.txt` |
| kuromoji 0.1.2 | Apache-2.0 | https://github.com/takuyaa/kuromoji.js — the package ships without a LICENSE file; the Apache License 2.0 text is at https://www.apache.org/licenses/LICENSE-2.0 |
| kuromoji dictionary (built from mecab-ipadic 2.7.0) | IPADIC license (permissive, notice required) | Copyright Nara Institute of Science and Technology (NAIST). See the license file in the mecab-ipadic distribution: https://github.com/taku910/mecab/tree/master/mecab-ipadic |
| uv (astral-sh/uv) | MIT OR Apache-2.0 | `bin/uv.exe`, used only to create the OCR Python environment. https://github.com/astral-sh/uv |
| Electron / Chromium | MIT / various | `LICENSE.electron.txt` and `LICENSES.chromium.html` next to `JunkoManga.exe` |

## Downloaded on request (not shipped in the installer)

| Component | License | When |
|---|---|---|
| JMdict (English) | CC BY-SA 4.0, © Electronic Dictionary Research and Development Group (EDRDG) | Settings › Dictionary or first-run setup |
| KANJIDIC2 | CC BY-SA 4.0, © EDRDG | same |
| jmdict-simplified (JSON packaging of the above) | CC BY-SA 4.0 (data), MIT (tools) | same — https://github.com/scriptin/jmdict-simplified |
| Python 3.11 (via uv) | PSF License | OCR setup |
| PyTorch, torchvision | BSD-3-Clause | OCR setup |
| manga-ocr (kha-white) and its model `manga-ocr-base` | Apache-2.0 | OCR setup |
| mokuro (includes comic-text-detector) | GPL-3.0 | OCR setup. JunkoManga does not redistribute mokuro; it is installed from PyPI into a separate folder on your PC and run as a separate process. |
| comic-text-detector model (`comictextdetector.pt`) | GPL-3.0 (dmMaze/comic-text-detector) | downloaded by manga-ocr/mokuro on first OCR |

Dictionary lookups on jisho.org use its public API; results are JMdict data (CC BY-SA 4.0, EDRDG).

JMdict/KANJIDIC2 usage follows the EDRDG licence statement: https://www.edrdg.org/edrdg/licence.html
