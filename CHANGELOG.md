# Changelog

All notable changes to this project will be documented in this file.

## [1.17.1](https://github.com/noetl/gui/compare/v1.17.0...v1.17.1) (2026-12-17)

### Bug Fixes

* **catalog:** credential picker follow-ups from the [#66](https://github.com/noetl/gui/issues/66) review ([#67](https://github.com/noetl/gui/issues/67)) ([75c9a94](https://github.com/noetl/gui/commit/75c9a941482bf0d27284ca16aad001ebf9ad0157)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.17.0](https://github.com/noetl/gui/compare/v1.16.1...v1.17.0) (2026-12-15)

### Features

* **catalog:** offer a credential picker for # ui:credential fields in the run dialog ([#66](https://github.com/noetl/gui/issues/66)) ([40d1673](https://github.com/noetl/gui/commit/40d16734512dfc1cc6d6a8473618569f2a582586)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.16.1](https://github.com/noetl/gui/compare/v1.16.0...v1.16.1) (2026-12-15)

### Bug Fixes

* **catalog:** block the run form only when the playbook YAML sets exposed_in_ui false ([#65](https://github.com/noetl/gui/issues/65)) ([6af73af](https://github.com/noetl/gui/commit/6af73afe6eb8c278cd395fe24c6c1c6a4bbd1dab)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.16.0](https://github.com/noetl/gui/compare/v1.15.1...v1.16.0) (2026-12-13)

### Features

* **catalog:** follow run results over the gateway execution stream, polling as fallback ([#61](https://github.com/noetl/gui/issues/61)) ([444c3a3](https://github.com/noetl/gui/commit/444c3a3cd5f8c8fed80c209706911b0dfd9c57c9)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.15.1](https://github.com/noetl/gui/compare/v1.15.0...v1.15.1) (2026-12-10)

### Bug Fixes

* **catalog:** hide the terminal step output on failed runs and cap the result size ([#58](https://github.com/noetl/gui/issues/58)) ([63984cb](https://github.com/noetl/gui/commit/63984cb27b5f2d3515cd94b14eaeb4b80f0dd000)), closes [#15](https://github.com/noetl/gui/issues/15) [#54](https://github.com/noetl/gui/issues/54)

## [1.15.0](https://github.com/noetl/gui/compare/v1.14.0...v1.15.0) (2026-12-08)

### Features

* **prompt:** add paging to the playbooks terminal command (--page, --limit) ([#55](https://github.com/noetl/gui/issues/55)) ([408ce1e](https://github.com/noetl/gui/commit/408ce1e7c193ce0d3e7a18a9819705d9a520f997)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.14.0](https://github.com/noetl/gui/compare/v1.13.0...v1.14.0) (2026-12-07)

### Features

* **catalog:** show the terminal step output in the run result panel, falling back to the latest step.exit ([#54](https://github.com/noetl/gui/issues/54)) ([83715fc](https://github.com/noetl/gui/commit/83715fcf0abe41e34e08b599ca5060ad34aef3db)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.13.0](https://github.com/noetl/gui/compare/v1.12.4...v1.13.0) (2026-12-06)

### Features

* **catalog:** block the run form for playbooks with exposed_in_ui false and render its description as markdown ([#53](https://github.com/noetl/gui/issues/53)) ([15134f5](https://github.com/noetl/gui/commit/15134f56d3347d63b666ec9cfab9f61186167ed5)), closes [#15](https://github.com/noetl/gui/issues/15)

## [1.12.4](https://github.com/noetl/gui/compare/v1.12.3...v1.12.4) (2026-12-05)

### Bug Fixes

* **catalog:** a path takes the kind of its latest version; retry without latest_only on 400/422 ([184a185](https://github.com/noetl/gui/commit/184a185b72f0ad95a25f68f99a3133bc1aad88c1))
* **catalog:** show only the latest version of each playbook ([4ddf9b5](https://github.com/noetl/gui/commit/4ddf9b50b65d937b6670cb3776fbb8ec2713b96b))

## [1.12.3](https://github.com/noetl/gui/compare/v1.12.2...v1.12.3) (2026-12-05)

### Bug Fixes

* **designer:** stop offering retired tool kinds (secrets, playbooks); demo flow uses playbook ([91f444e](https://github.com/noetl/gui/commit/91f444e6b92a556f1d5aec5defe50091ccf49509))

## [1.12.2](https://github.com/noetl/gui/compare/v1.12.1...v1.12.2) (2026-09-25)

### Bug Fixes

* **landing:** give both questionnaires an unmistakable ending ([3fed33c](https://github.com/noetl/gui/commit/3fed33c58c60204877fdafee7250fd40f046a3b8))
* **landing:** make the hidden attribute actually hide, so the chips stop ([3879588](https://github.com/noetl/gui/commit/3879588dee144d3f4db31b70c435e808406f8a15))

## [1.12.1](https://github.com/noetl/gui/compare/v1.12.0...v1.12.1) (2026-09-25)

### Bug Fixes

* **landing:** stop the flex column from flattening generated playbook cards ([f73b52f](https://github.com/noetl/gui/commit/f73b52fe4a5991d4d2fa9884677bb67b7e1ef9fd))

## [1.12.0](https://github.com/noetl/gui/compare/v1.11.1...v1.12.0) (2026-09-24)

### Features

* **gui:** EHDB record browser + pre-flight for the silent playbook stalls ([7d23dee](https://github.com/noetl/gui/commit/7d23dee1e089a5b9a0ab50d3089a4e679601aa64)), closes [adiona/frontend#29](https://github.com/adiona/frontend/issues/29)
* **landing:** A2A agent-mesh showcase + saqbit quantum link-out ([b220ca6](https://github.com/noetl/gui/commit/b220ca6962bef33b21d6afc174a92f4e825286ca))
* **landing:** A2A tile links straight to the architecture wiki ([5e46466](https://github.com/noetl/gui/commit/5e464668effff472960ac303aa6412017ab68187))
* **landing:** add the drug design showcase tile ([1817db8](https://github.com/noetl/gui/commit/1817db85a273c529d726ca9bb11a0f72ccbf8067))
* **landing:** add the security and compliance showcase tile ([062ed60](https://github.com/noetl/gui/commit/062ed600125f507fb1f0e4d4053015da29add9d8))
* **landing:** add the SLM training cycle tile, completing the showcase at ten ([2813948](https://github.com/noetl/gui/commit/2813948bf40832bb1609b9a73d37144bed9e66aa))
* **landing:** analysis-grade intake questionnaires — and commit the site ([c38681f](https://github.com/noetl/gui/commit/c38681fc2c95f97212d8d087860895639a12e733))
* **landing:** Console entry pointing at the real product ([ee7c20c](https://github.com/noetl/gui/commit/ee7c20c2bf4a0717798adebf9fe6629306f3299e))
* **landing:** noetl.ai public landing — simulated demo, waitlist, feedback ([d88bcd7](https://github.com/noetl/gui/commit/d88bcd710fcb9627b21e53ac369e2806113f3b79))
* **landing:** text to playbook, a featured authoring chat ([5579168](https://github.com/noetl/gui/commit/5579168eb4145afde49633bd9f672e2a7cfaa4e0))

### Bug Fixes

* **landing:** derive A2A weights from signal counts, drop dead confidence, add a cyber example ([3476de3](https://github.com/noetl/gui/commit/3476de34955d15aa1ed9e7ba1321009b62ee8176))
* **landing:** the console lives at console.noetl.ai, not gui.noetl.ai ([fe821ca](https://github.com/noetl/gui/commit/fe821ca3974f8463afcaf423df226b2fbba5391b))

## [1.11.1](https://github.com/noetl/gui/compare/v1.11.0...v1.11.1) (2026-06-10)

### Bug Fixes

* **gui:** recover credential View/Edit for pre-wallet (un-decryptable) records ([#36](https://github.com/noetl/gui/issues/36)) ([f5d43b6](https://github.com/noetl/gui/commit/f5d43b6e474139ed26cc756bb2f8dd80cced5b41))

## [1.11.0](https://github.com/noetl/gui/compare/v1.10.4...v1.11.0) (2026-05-10)

### Features

* **widgets:** app:form button template substitution with {fieldId} placeholders ([74f97f9](https://github.com/noetl/gui/commit/74f97f9a8dfd0ff3a9003a01718452027ab069f3))

## [1.10.4](https://github.com/noetl/gui/compare/v1.10.3...v1.10.4) (2026-05-09)

### Bug Fixes

* **gui:** stop widget button click propagation ([#33](https://github.com/noetl/gui/issues/33)) ([38c00ae](https://github.com/noetl/gui/commit/38c00ae58979d3e62bfb68345eedffd44d8c24d6))

## [1.10.3](https://github.com/noetl/gui/compare/v1.10.2...v1.10.3) (2026-05-09)

### Bug Fixes

* **gui:** keep canvas widget command reruns in place ([#32](https://github.com/noetl/gui/issues/32)) ([c79ae30](https://github.com/noetl/gui/commit/c79ae3001550c966b79c9dc465e01008c2842413))

## [1.10.2](https://github.com/noetl/gui/compare/v1.10.1...v1.10.2) (2026-05-09)

### Bug Fixes

* **gui:** canvas form-submit preventDefault + report shows render type when widget present ([#31](https://github.com/noetl/gui/issues/31)) ([bfa0b90](https://github.com/noetl/gui/commit/bfa0b90d83ea90498f802ce7c2991296452ee5c4))

## [1.10.1](https://github.com/noetl/gui/compare/v1.10.0...v1.10.1) (2026-05-09)

### Bug Fixes

* **gui:** canvas + gateway path target the new travel agent playbook ([#30](https://github.com/noetl/gui/issues/30)) ([d8bdd2b](https://github.com/noetl/gui/commit/d8bdd2bef4dea524bc6c20d15252ce0f48db6d42))

## [1.10.0](https://github.com/noetl/gui/compare/v1.9.1...v1.10.0) (2026-05-09)

### Features

* **gui:** travel verb in prompt + widget render in travel canvas ([#29](https://github.com/noetl/gui/issues/29)) ([fa3101c](https://github.com/noetl/gui/commit/fa3101c14b0b0bba09991a25f1d3aebb7c37b606))

## [1.9.1](https://github.com/noetl/gui/compare/v1.9.0...v1.9.1) (2026-05-09)

### Bug Fixes

* **gui:** pass catalog version from prompt run command ([#28](https://github.com/noetl/gui/issues/28)) ([179afb7](https://github.com/noetl/gui/commit/179afb773e80dd61d6c1978b2fce88094bbc46f1))

## [1.9.0](https://github.com/noetl/gui/compare/v1.8.0...v1.9.0) (2026-05-09)

### Features

* **gui:** rewrite localhost API base for LAN access + auto-render widgets after run ([#27](https://github.com/noetl/gui/issues/27)) ([5538954](https://github.com/noetl/gui/commit/55389544185b0f171d648133b8af30693b556355))

## [1.8.0](https://github.com/noetl/gui/compare/v1.7.0...v1.8.0) (2026-05-08)

### Features

* **gui:** chatui-aligned widget renderer for NoetlPrompt ([#26](https://github.com/noetl/gui/issues/26)) ([1eabe4d](https://github.com/noetl/gui/commit/1eabe4d7d9af18e1b4b9500ca2e59c670947cb40))

## [1.7.0](https://github.com/noetl/gui/compare/v1.6.0...v1.7.0) (2026-05-04)

### Features

* **gateway-assistant:** direct-mode submit path (no gateway required) ([#25](https://github.com/noetl/gui/issues/25)) ([5da6b34](https://github.com/noetl/gui/commit/5da6b34229a41444fdc395ea2b472ea046f8953e)), closes [#24](https://github.com/noetl/gui/issues/24) [noetl/gui#23](https://github.com/noetl/gui/issues/23) [noetl/gui#24](https://github.com/noetl/gui/issues/24)

## [1.6.0](https://github.com/noetl/gui/compare/v1.5.0...v1.6.0) (2026-05-04)

### Features

* **gateway-assistant:** clickable connection diagnostic popover ([#24](https://github.com/noetl/gui/issues/24)) ([818b76a](https://github.com/noetl/gui/commit/818b76a788288f6bc08c7da2b315965a008f45c6)), closes [noetl/gui#19](https://github.com/noetl/gui/issues/19)

## [1.5.0](https://github.com/noetl/gui/compare/v1.4.2...v1.5.0) (2026-05-04)

### Features

* **prompt:** bare route names work as `cd <route>` shortcuts ([#23](https://github.com/noetl/gui/issues/23)) ([6acf1c0](https://github.com/noetl/gui/commit/6acf1c02c2c65889c980ab2aa7e1558f83c97aaf)), closes [noetl/gui#19](https://github.com/noetl/gui/issues/19)

## [1.4.2](https://github.com/noetl/gui/compare/v1.4.1...v1.4.2) (2026-05-01)

### Bug Fixes

* **prompt:** prefer latest MCP terminal agents ([#22](https://github.com/noetl/gui/issues/22)) ([8e220ce](https://github.com/noetl/gui/commit/8e220ceac5cb4aa19b4880bad90ccda109c9b766))

## [1.4.1](https://github.com/noetl/gui/compare/v1.4.0...v1.4.1) (2026-05-01)

### Bug Fixes

* **prompt:** render MCP tools as terminal tables ([#21](https://github.com/noetl/gui/issues/21)) ([5b0ac7c](https://github.com/noetl/gui/commit/5b0ac7c9693e36b65cb7c78fdf68f2ba3f76462a))

## [1.4.0](https://github.com/noetl/gui/compare/v1.3.2...v1.4.0) (2026-04-30)

### Features

* **prompt:** support generic MCP workspace calls ([#20](https://github.com/noetl/gui/issues/20)) ([ee8e5ec](https://github.com/noetl/gui/commit/ee8e5ecc3105b826aede8b8f9214a5628aafa1be))

## [1.3.2](https://github.com/noetl/gui/compare/v1.3.1...v1.3.2) (2026-04-29)

### Bug Fixes

* **prompt:** keep action-chip labels on one line under long descriptions ([#19](https://github.com/noetl/gui/issues/19)) ([84467f3](https://github.com/noetl/gui/commit/84467f3b6a3ed37ccabc52996d8c47dbb94ffdc0)), closes [noetl/gui#16](https://github.com/noetl/gui/issues/16) [noetl/gui#17](https://github.com/noetl/gui/issues/17) [noetl/gui#18](https://github.com/noetl/gui/issues/18)

## [1.3.1](https://github.com/noetl/gui/compare/v1.3.0...v1.3.1) (2026-04-29)

### Bug Fixes

* **catalog-run:** Copilot pass-1 review follow-up on [#16](https://github.com/noetl/gui/issues/16) ([#17](https://github.com/noetl/gui/issues/17)) ([216397f](https://github.com/noetl/gui/commit/216397f0a78c7cc873ab8a5272c43c3e7086fdc9))

## [1.3.0](https://github.com/noetl/gui/compare/v1.2.0...v1.3.0) (2026-04-29)

### Features

* **catalog:** friendly playbook run dialog backed by /ui_schema (architecture phase 4) ([#16](https://github.com/noetl/gui/issues/16)) ([d6c47ca](https://github.com/noetl/gui/commit/d6c47ca259b55dcb55554e41cd1c08beb1a9ceb8)), closes [noetl/noetl#392](https://github.com/noetl/noetl/issues/392) [#37](https://github.com/noetl/gui/issues/37)

## [1.2.0](https://github.com/noetl/gui/compare/v1.1.2...v1.2.0) (2026-04-28)

### Features

* **theme:** rebuild dark + light themes around nushell.sh aesthetic ([#14](https://github.com/noetl/gui/issues/14)) ([092bb9e](https://github.com/noetl/gui/commit/092bb9e6d7a2340bd487bb02bf2c229de3545627)), closes [#181a23](https://github.com/noetl/gui/issues/181a23) [#fbf6](https://github.com/noetl/gui/issues/fbf6) [#4eb960](https://github.com/noetl/gui/issues/4eb960) [#1a7f5](https://github.com/noetl/gui/issues/1a7f5) [#f7768](https://github.com/noetl/gui/issues/f7768) [#c2410](https://github.com/noetl/gui/issues/c2410)

## [1.1.2](https://github.com/noetl/gui/compare/v1.1.1...v1.1.2) (2026-04-28)

### Bug Fixes

* **gui:** quiet nginx and frontend login-related logs ([#13](https://github.com/noetl/gui/issues/13)) ([2fb7682](https://github.com/noetl/gui/commit/2fb768298b2fe6d75deab6405fb76cf9a12c7cce))

## [1.1.1](https://github.com/noetl/gui/compare/v1.1.0...v1.1.1) (2026-04-28)

### Bug Fixes

* remove direct MCP proxy from GUI ([#12](https://github.com/noetl/gui/issues/12)) ([7012e8d](https://github.com/noetl/gui/commit/7012e8d7cbac7f45009bd563d164497d13da5f21))

## [1.1.0](https://github.com/noetl/gui/compare/v1.0.7...v1.1.0) (2026-04-27)

### Features

* route MCP terminal commands through agents ([#11](https://github.com/noetl/gui/issues/11)) ([b1d61a1](https://github.com/noetl/gui/commit/b1d61a15b6dc4bfe8b3d76ae8af7183dbf8c4637))

## [1.0.7](https://github.com/noetl/gui/compare/v1.0.6...v1.0.7) (2026-04-26)

### Bug Fixes

* release kubernetes mcp terminal ([4a9592a](https://github.com/noetl/gui/commit/4a9592aab8207fbb491569a22b8b92e8368502ba))

## [1.0.6](https://github.com/noetl/gui/compare/v1.0.5...v1.0.6) (2026-04-26)

### Bug Fixes

* **ui:** release terminal workspace panes ([15aaaf2](https://github.com/noetl/gui/commit/15aaaf27bc10cd08ee7d6af644166c3c79c468c2))

## [1.0.5](https://github.com/noetl/gui/compare/v1.0.4...v1.0.5) (2026-03-17)

### Bug Fixes

* use canonical workload and status execution APIs ([b2d93ea](https://github.com/noetl/gui/commit/b2d93ea0adfe470f5eeabb7294bd51615654897c))

## [1.0.4](https://github.com/noetl/gui/compare/v1.0.3...v1.0.4) (2026-03-12)

### Bug Fixes

* Update release workflow AHM-4253 ([8775573](https://github.com/noetl/gui/commit/8775573d7b63fc760e55d86fc00df73e383af0cb))

## [1.0.3](https://github.com/noetl/gui/compare/v1.0.2...v1.0.3) (2026-03-12)

### Bug Fixes

* Update semantic release config AHM-4253 ([336e71a](https://github.com/noetl/gui/commit/336e71aeb0beeffc23213a08326a63f997dc3b28))

## [1.0.2](https://github.com/noetl/gui/compare/v1.0.1...v1.0.2) (2026-03-12)

### Bug Fixes

* Create build_on_release workflow AHM-4253 ([0e2b142](https://github.com/noetl/gui/commit/0e2b1425dbccac6e3ab9e8f5d771ba42828f7593))

## [1.0.1](https://github.com/noetl/gui/compare/v1.0.0...v1.0.1) (2026-03-02)

### Bug Fixes

* remove build-time gateway env from Dockerfile ([f149bd2](https://github.com/noetl/gui/commit/f149bd2eb932623ebd89fea993e6ecf6bc34df47))

## 1.0.0 (2026-03-02)

### Features

* import gui app and add image release automation ([3eebe98](https://github.com/noetl/gui/commit/3eebe9886e5de66327585a4c95b86654152bf113))
