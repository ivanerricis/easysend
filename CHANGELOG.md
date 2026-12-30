# Changelog

## [0.12.0](https://github.com/ivanerricis/easysend/compare/v0.11.0...v0.12.0) (2026-12-30)


### Features

* update from the app, uploads only over wi-fi and icon shortcuts on android ([#176](https://github.com/ivanerricis/easysend/issues/176)) ([f2ff5c3](https://github.com/ivanerricis/easysend/commit/f2ff5c3f569b7e057087dbf750e6c75637aad8c6))

## [0.11.0](https://github.com/ivanerricis/easysend/compare/v0.10.0...v0.11.0) (2026-12-29)


### Features

* fingerprint sign in and lock in the android app ([#174](https://github.com/ivanerricis/easysend/issues/174)) ([fc612f2](https://github.com/ivanerricis/easysend/commit/fc612f2cd2f9b7f76949b52c521e818513c8c14b))

## [0.10.0](https://github.com/ivanerricis/easysend/compare/v0.9.0...v0.10.0) (2026-12-29)


### Features

* open links and send to upload requests from the android app ([#171](https://github.com/ivanerricis/easysend/issues/171)) ([e29d1e7](https://github.com/ivanerricis/easysend/commit/e29d1e717b4a919f25494d2061888127de2b3543))
* sign in with a passkey ([#173](https://github.com/ivanerricis/easysend/issues/173)) ([5e23f74](https://github.com/ivanerricis/easysend/commit/5e23f74d8045626e77947847dfb9b121d66b2ba4))
* suggest the recipients used before ([#172](https://github.com/ivanerricis/easysend/issues/172)) ([6a80970](https://github.com/ivanerricis/easysend/commit/6a80970c336508eb5f2428fbc928bc6a347e5da9))
* tell people about expiring transfers, a full disk and a new app ([#170](https://github.com/ivanerricis/easysend/issues/170)) ([c0eb95c](https://github.com/ivanerricis/easysend/commit/c0eb95c93a135c3e4660170352c6261d35166889))


### Bug Fixes

* **api:** keep the logo and the button of the emails readable in dark mode ([#168](https://github.com/ivanerricis/easysend/issues/168)) ([2a892c2](https://github.com/ivanerricis/easysend/commit/2a892c2f03d4c311dfc83a02c83caa092e1b8b49))

## [0.9.0](https://github.com/ivanerricis/easysend/compare/v0.8.0...v0.9.0) (2026-12-28)


### Features

* android app with background uploads ([#157](https://github.com/ivanerricis/easysend/issues/157)) ([26418aa](https://github.com/ivanerricis/easysend/commit/26418aa00262df516ab97a42c0d0e7e6b53dfb87))

## [0.8.0](https://github.com/ivanerricis/easysend/compare/v0.7.0...v0.8.0) (2026-12-27)


### Features

* **web:** receive files from the Android Share menu ([#152](https://github.com/ivanerricis/easysend/issues/152)) ([8e13055](https://github.com/ivanerricis/easysend/commit/8e1305531297c625051d206e83ac8a3bfdbf621b))


### Bug Fixes

* **web:** apply the corner radius everywhere and tidy the send page on phones ([#154](https://github.com/ivanerricis/easysend/issues/154)) ([216212b](https://github.com/ivanerricis/easysend/commit/216212ba1dcdebaa9af77fc3dfcf5128285ce48d))

## [0.7.0](https://github.com/ivanerricis/easysend/compare/v0.6.7...v0.7.0) (2026-12-27)


### Features

* **web:** restyle the site for computers ([#146](https://github.com/ivanerricis/easysend/issues/146)) ([8fc8bf0](https://github.com/ivanerricis/easysend/commit/8fc8bf0dbc9762271de4b3a185b1bb451c1c21d2))
* **web:** restyle the site for phones ([#144](https://github.com/ivanerricis/easysend/issues/144)) ([16a9e64](https://github.com/ivanerricis/easysend/commit/16a9e64331004306065f5db5a61033256d859419))


### Bug Fixes

* **web:** give controls with the same role the same look ([#150](https://github.com/ivanerricis/easysend/issues/150)) ([87d1d97](https://github.com/ivanerricis/easysend/commit/87d1d97e346c3b14a763c861bea3ad9c464c3054))
* **web:** make the 2FA code field as wide as the form ([#148](https://github.com/ivanerricis/easysend/issues/148)) ([3993e7c](https://github.com/ivanerricis/easysend/commit/3993e7ce24deeba0f156cc70185fd8d572dd80cf))
* **web:** show the logo in the icon of the installed app ([#141](https://github.com/ivanerricis/easysend/issues/141)) ([b59503a](https://github.com/ivanerricis/easysend/commit/b59503a4cbb680da9ef277f6cd0cc9e1c2c53c25))

## [0.6.7](https://github.com/ivanerricis/easysend/compare/v0.6.6...v0.6.7) (2026-12-27)


### Bug Fixes

* **api:** handle a taken port, a running migration at shutdown and failed update checks ([#136](https://github.com/ivanerricis/easysend/issues/136)) ([ea94d01](https://github.com/ivanerricis/easysend/commit/ea94d016bb7ccacbbae5ef60ad23681225a7d709))
* suspend the upload links of disabled users and close two gaps in the tus routes ([#134](https://github.com/ivanerricis/easysend/issues/134)) ([bc1d357](https://github.com/ivanerricis/easysend/commit/bc1d35759dc0e5693a5bc3fe0e12a16c325a9cae))
* **web:** show the errors of pages, lists and link passwords instead of leaving users stuck ([#139](https://github.com/ivanerricis/easysend/issues/139)) ([370270a](https://github.com/ivanerricis/easysend/commit/370270abd31476615ecd40d132257df24135749c))

## [0.6.6](https://github.com/ivanerricis/easysend/compare/v0.6.5...v0.6.6) (2026-12-26)


### Bug Fixes

* **api:** recheck rows before the cleanup deletes them, keep the old master key and make S3 uploads sturdier ([#124](https://github.com/ivanerricis/easysend/issues/124)) ([f3e19b1](https://github.com/ivanerricis/easysend/commit/f3e19b17f0864cdabb5a2ddc3300e405d9f3916f))
* ask for the password before enabling 2FA, forget drafts at logout and never fake a logout ([#122](https://github.com/ivanerricis/easysend/issues/122)) ([df578ca](https://github.com/ivanerricis/easysend/commit/df578caeba8fab1e6e11b8e31e66e64c5e140780))
* **web:** go to the login only once at logout ([#131](https://github.com/ivanerricis/easysend/issues/131)) ([29e1b60](https://github.com/ivanerricis/easysend/commit/29e1b6009017b149794b940b6aad5dec0fbb3ffe))
* **web:** survive short outages while files are encrypted and report unreadable dropped files ([#127](https://github.com/ivanerricis/easysend/issues/127)) ([e53b79a](https://github.com/ivanerricis/easysend/commit/e53b79a5f1beb0659f31567d3fc4ab21ed1e8095))

## [0.6.5](https://github.com/ivanerricis/easysend/compare/v0.6.4...v0.6.5) (2026-12-26)


### Bug Fixes

* **web:** keep the upload on screen when refreshing its settings fails ([#119](https://github.com/ivanerricis/easysend/issues/119)) ([03457e0](https://github.com/ivanerricis/easysend/commit/03457e0db6b4ee8e44702f92b031f524ae1ac696))

## [0.6.4](https://github.com/ivanerricis/easysend/compare/v0.6.3...v0.6.4) (2026-12-26)


### Bug Fixes

* **api:** protect the disk reserve across transfers, keep the old domain while the tunnel changes and queue file deletions ([#113](https://github.com/ivanerricis/easysend/issues/113)) ([58d55b6](https://github.com/ivanerricis/easysend/commit/58d55b64d0c8a93cdf7c4747dd0df99ea230e970))
* keep link tokens out of the nginx log, count IPv6 networks in every limit and cancel old reset links ([#111](https://github.com/ivanerricis/easysend/issues/111)) ([70791ac](https://github.com/ivanerricis/easysend/commit/70791acfbe4ecbcd0ea4d9fa0e75a7609e72569e))
* **web:** keep the upload page fast with thousands of files and make the first load lighter ([#116](https://github.com/ivanerricis/easysend/issues/116)) ([dcd9153](https://github.com/ivanerricis/easysend/commit/dcd9153bf9183ba11bab0074791f9feaf04796e5))

## [0.6.3](https://github.com/ivanerricis/easysend/compare/v0.6.2...v0.6.3) (2026-12-24)


### Bug Fixes

* always back up before a deploy, refuse downgrades from the panel and verify the release files ([#106](https://github.com/ivanerricis/easysend/issues/106)) ([d11393d](https://github.com/ivanerricis/easysend/commit/d11393d2e6f0b47e9a126452a0e7a980b22ba393))
* **api:** keep strangers from locking accounts and accept any instance name in the two-factor setup ([#104](https://github.com/ivanerricis/easysend/issues/104)) ([45316d9](https://github.com/ivanerricis/easysend/commit/45316d9c63b61af8abee9af2e301a3a5e53ba116))
* refresh admin pages after transfer changes, resume uploads with cleaned names and keep buttons out of card links ([#108](https://github.com/ivanerricis/easysend/issues/108)) ([cb07800](https://github.com/ivanerricis/easysend/commit/cb078009e5bbcf68349bd7f1320fafd1d28f27ee))

## [0.6.2](https://github.com/ivanerricis/easysend/compare/v0.6.1...v0.6.2) (2026-12-24)


### Bug Fixes

* **api:** count password guesses before checking them and protect the stored SMTP password ([#97](https://github.com/ivanerricis/easysend/issues/97)) ([9be957f](https://github.com/ivanerricis/easysend/commit/9be957ffda2c3343d8b40f0301e5b760a3ce7310))
* **api:** refuse a wrong master key, recover interrupted storage moves and keep the bucket until its deletions end ([#100](https://github.com/ivanerricis/easysend/issues/100)) ([fa2ab1f](https://github.com/ivanerricis/easysend/commit/fa2ab1feb907c743bf8d10c4b7c0ebd0c110bbe1))
* free the space held by abandoned guest uploads, make zip downloads of many files work and update the install commands ([#102](https://github.com/ivanerricis/easysend/issues/102)) ([4e23c16](https://github.com/ivanerricis/easysend/commit/4e23c1690721c756d327e94237e83e6e53cd91f9))

## [0.6.1](https://github.com/ivanerricis/easysend/compare/v0.6.0...v0.6.1) (2026-12-23)


### Bug Fixes

* **api:** never delete stored files that are in use or belong to another instance ([#89](https://github.com/ivanerricis/easysend/issues/89)) ([e56383d](https://github.com/ivanerricis/easysend/commit/e56383df1826733b24de919a2fae1f577d42adfa))
* **deploy:** keep the database when a deploy fails early and make restores work ([#92](https://github.com/ivanerricis/easysend/issues/92)) ([04990c2](https://github.com/ivanerricis/easysend/commit/04990c292b1c75cf86b699147eafbf8ca491fa8a))
* keep uploads and their confirmation reliable when S3, email or navigation get in the way ([#94](https://github.com/ivanerricis/easysend/issues/94)) ([3578455](https://github.com/ivanerricis/easysend/commit/35784554256262d4918f32bcf9b0093d87f44c4c))

## [0.6.0](https://github.com/ivanerricis/easysend/compare/v0.5.0...v0.6.0) (2026-12-22)


### Features

* upload up to three files of a transfer in parallel ([#85](https://github.com/ivanerricis/easysend/issues/85)) ([3ff9dd6](https://github.com/ivanerricis/easysend/commit/3ff9dd62524efdeb230f3336013abc1700a5ddf9))


### Bug Fixes

* **docker:** update nginx to 1.30.7 and patch vulnerable dependencies ([#86](https://github.com/ivanerricis/easysend/issues/86)) ([33b337a](https://github.com/ivanerricis/easysend/commit/33b337a73cb810e82bd8c9b4b44093bdea242f98))
* stop losing files that fail to be stored and raise the guest upload limit ([#87](https://github.com/ivanerricis/easysend/issues/87)) ([1be202c](https://github.com/ivanerricis/easysend/commit/1be202cb9429c536a4592d05326997cb771d8cf3))
* **web:** equal-height filled and outline buttons, faster button hover; fix local:up ([#66](https://github.com/ivanerricis/easysend/issues/66)) ([e74727e](https://github.com/ivanerricis/easysend/commit/e74727efadc8e40ed099a3f214e2ab7af443ceff))
* **web:** list theme and language inline in the user menu on mobile and repair corrupted separators ([#67](https://github.com/ivanerricis/easysend/issues/67)) ([bf79378](https://github.com/ivanerricis/easysend/commit/bf793788d363245d8ea8206284c7f7357da66266))
* **web:** make the corner radius setting work and even out sidebar and dialog controls ([#64](https://github.com/ivanerricis/easysend/issues/64)) ([635726d](https://github.com/ivanerricis/easysend/commit/635726d827f8dd17aee4f0a9011c8ea053c71ce8))

## [0.5.0](https://github.com/ivanerricis/easysend/compare/v0.4.0...v0.5.0) (2026-11-04)


### Features

* allow transfers and upload requests without expiry ([#62](https://github.com/ivanerricis/easysend/issues/62)) ([72b0eca](https://github.com/ivanerricis/easysend/commit/72b0eca5ced714f20276f984e24080c66cb92d4e))


### Bug Fixes

* **web:** align the public pages on one column and quiet the UI chrome ([#27](https://github.com/ivanerricis/easysend/issues/27)) ([f9291f8](https://github.com/ivanerricis/easysend/commit/f9291f889d5f84450e77685a67e64e326b54f54c))

## [0.4.0](https://github.com/ivanerricis/easysend/compare/v0.3.0...v0.4.0) (2026-11-04)


### Features

* folders in transfers (phase 10) ([#60](https://github.com/ivanerricis/easysend/issues/60)) ([c2ba29c](https://github.com/ivanerricis/easysend/commit/c2ba29c09847bd2c34b16e428ce97b79b8592c2b))


### Bug Fixes

* address open CodeQL and Dependabot alerts ([#59](https://github.com/ivanerricis/easysend/issues/59)) ([4ab5906](https://github.com/ivanerricis/easysend/commit/4ab5906a4be25d4472c0644a97d09875cefc68bf))
* **scripts:** refuse the one-click update runner in a protected install directory ([#54](https://github.com/ivanerricis/easysend/issues/54)) ([f4a69c2](https://github.com/ivanerricis/easysend/commit/f4a69c25da0c706d76bea7ef2d106732ccbf4675))
* **web:** keep dialog buttons inside the dialog and fail E2E on overflowing dialogs ([#58](https://github.com/ivanerricis/easysend/issues/58)) ([d5792cb](https://github.com/ivanerricis/easysend/commit/d5792cba72a2e810dbd13a7ea2e9d92076b7ffbc))
* **web:** keep the visible text in the accessible name of the copy-link and update-notice links ([#61](https://github.com/ivanerricis/easysend/issues/61)) ([f2022d8](https://github.com/ivanerricis/easysend/commit/f2022d80918fc8254d5b8109c613aca38b8eb3c0))
* **web:** reload on stale chunks after an update and stop the layout shift on open menus ([#55](https://github.com/ivanerricis/easysend/issues/55)) ([d0eab44](https://github.com/ivanerricis/easysend/commit/d0eab44122384708d76e25931205a49047e67ece))

## [0.3.0](https://github.com/ivanerricis/easysend/compare/v0.2.0...v0.3.0) (2026-11-04)


### Features

* selectable S3-compatible storage (phase 9) ([#52](https://github.com/ivanerricis/easysend/issues/52)) ([d38d507](https://github.com/ivanerricis/easysend/commit/d38d5074b03869e434bfc1d93955efd3e0065ef3))

## [0.2.0](https://github.com/ivanerricis/easysend/compare/v0.1.1...v0.2.0) (2026-11-04)


### Features

* configurable host folder for the data (DATA_PATH) ([#40](https://github.com/ivanerricis/easysend/issues/40)) ([6d61861](https://github.com/ivanerricis/easysend/commit/6d61861c91af876b14acea774ed67b22372e1890))
* one-click update from the admin panel (phase 7) ([#26](https://github.com/ivanerricis/easysend/issues/26)) ([e24e7cd](https://github.com/ivanerricis/easysend/commit/e24e7cd949d2e0379ac70181dfa609815baf1eb8))
* upload request links (phase 8) ([#49](https://github.com/ivanerricis/easysend/issues/49)) ([cd78716](https://github.com/ivanerricis/easysend/commit/cd78716b69160163d247de2819d457f1e2205bb3))
* **web:** copy the share link from the transfers tables ([#46](https://github.com/ivanerricis/easysend/issues/46)) ([4f21652](https://github.com/ivanerricis/easysend/commit/4f216523a42fa8be6fe7b066d70d9ac9a141cc5e))


### Bug Fixes

* **api:** create the tus upload directory synchronously ([#48](https://github.com/ivanerricis/easysend/issues/48)) ([8e0f19c](https://github.com/ivanerricis/easysend/commit/8e0f19c3d592e582f02cc7999a77aac3d15d8dbf))
* patch audited dependencies and restore the pointer cursor ([#38](https://github.com/ivanerricis/easysend/issues/38)) ([a387809](https://github.com/ivanerricis/easysend/commit/a387809af79f89c4efba588ca7fb60b2ba1615bf))
* remove the old DNS record after a domain change and warn about a stale PUBLIC_URL ([#47](https://github.com/ivanerricis/easysend/issues/47)) ([200f35c](https://github.com/ivanerricis/easysend/commit/200f35cdde2266e9ad3801ea24b72c5f2ea4b84b))
* **upload:** accept files whose type the browser does not know ([#24](https://github.com/ivanerricis/easysend/issues/24)) ([bc69949](https://github.com/ivanerricis/easysend/commit/bc699499328299d825b2c40b6436ac77cb9fbdce))
* **web:** give every form field an id or name ([#25](https://github.com/ivanerricis/easysend/issues/25)) ([7386e44](https://github.com/ivanerricis/easysend/commit/7386e446891a2f94815be8c8b1be0da640dd8e51))

## [0.1.1](https://github.com/ivanerricis/easysend/compare/v0.1.0...v0.1.1) (2026-10-21)


### Bug Fixes

* **docs:** run VitePress on a patched vite 6 ([#21](https://github.com/ivanerricis/easysend/issues/21)) ([441dc27](https://github.com/ivanerricis/easysend/commit/441dc273cc1580292b320c97046df70407f807b3))
* **web:** keep the focus in the field while typing after a failed submit ([#23](https://github.com/ivanerricis/easysend/issues/23)) ([40dabd3](https://github.com/ivanerricis/easysend/commit/40dabd3450bda65872e7cd3225139207fddbfb5d))

## 0.1.0 (2026-10-20)


### Features

* add EasySend logo and web icons ([#12](https://github.com/ivanerricis/easysend/issues/12)) ([33d9645](https://github.com/ivanerricis/easysend/commit/33d964571f49c801f6e85dcb2d5f63872818232b))
* authentication, 2FA and user management (phase 2) ([#13](https://github.com/ivanerricis/easysend/issues/13)) ([ee8fd24](https://github.com/ivanerricis/easysend/commit/ee8fd2498114ef0c9135a22a8a16ac9efe55b947))
* foundations and API contract (phase 1) ([#10](https://github.com/ivanerricis/easysend/issues/10)) ([0b82958](https://github.com/ivanerricis/easysend/commit/0b82958a7c6d1e49d56e7407c5729bb38f2f1e6c))
* hardening, E2E, release and deploy (phase 6) ([#18](https://github.com/ivanerricis/easysend/issues/18)) ([5280895](https://github.com/ivanerricis/easysend/commit/528089598d96558f7d37fa8ad53928872ecd7f8a))
* setup wizard, Cloudflare and branded email (phase 4) ([#15](https://github.com/ivanerricis/easysend/issues/15)) ([31b387e](https://github.com/ivanerricis/easysend/commit/31b387ec9edb448fb3f15ad70b0b3f483bb417eb))
* uploads, encryption, downloads and cleanup (phase 3) ([#14](https://github.com/ivanerricis/easysend/issues/14)) ([c43802c](https://github.com/ivanerricis/easysend/commit/c43802c8ce399bf4d86aafe9de45e2217beb3395))
* web interface (phase 5) ([#16](https://github.com/ivanerricis/easysend/issues/16)) ([8c226c6](https://github.com/ivanerricis/easysend/commit/8c226c6bc6791a9d41f6e87018526ae00f0c6ef7))
