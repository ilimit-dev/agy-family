# 可信发行 v1（测试密钥）

PR2 提供安装前验证库。运行 `node --test test/trusted-release.test.mjs` 可在 Linux/macOS 使用 Node ≥22.13、npm 和 tar 完成演练。现有 CI 的 `npm test` 也会打包当前 checkout、读取包内 package.json、签名、启动回环 HTTP registry、下载并验证实际 tgz。成功返回经过验证的字节副本。机器 updater 应直接暂存这些字节，禁止根据 URL 再次下载后安装。

## 签名和字段

三种签名均为 Ed25519。公钥编码为 DER SPKI 的标准带填充 Base64，签名是 64 字节的标准 Base64。签名输入为 ASCII 前缀 `agy-family/v1/`、角色名（trust、manifest 或 build）、单个 LF，随后是规范正文的 UTF-8 字节。信封为 `{body,signature}`，切根信封另带 previousSignature。

正文只接受下表的全部字段。所有字段名为 ASCII。字段名按码元升序排列，字符串按 ECMAScript JSON.stringify 转义，紧凑 JSON 无 BOM、空白和末尾换行。数值只允许正安全整数，十进制编码。仅 trust 正文的 key 可取 JSON 字面量 null，其规范字节为小写 ASCII null。签名针对解码后的规范正文；外层传输格式不参与摘要。实现方应使用同一个解码结果进行验签和字段判断。SHA-256 一律编码为 `sha256:` 加 64 位小写 hex。

| 正文 | 字段与语义 |
| --- | --- |
| trust | schemaVersion=1、trustEpoch、issuedAt、expiresAt、rootVersion、root、keyVersion、key、retiredKeys。retiredKeys 是必填数组，初始为空，按 ASCII 升序列出所有永久退役在线公钥的 SHA-256 SPKI DER 摘要，不允许重复。root/key 为公钥。暂停状态必须使用 JSON null；空字符串或缺失 key 均拒绝。 |
| manifest | schemaVersion=1、packageName、version、repository、tarballSha256（压缩成品）、length（字节数）、engines、publishedAt、expiresAt、sequence、keyId（在线 SPKI DER 摘要）、trustEpoch。 |
| build | schemaVersion=1、repository、packageName、version、engines、tarballSha256。独立测试 builder 对从打包结果读取的包身份、压缩字节和模拟源仓库作证。 |

仅接受包 agy-family 和本 fork 的规范仓库地址 https://github.com/ilimit-dev/agy-family 。version 使用与控制面共享的精确 SemVer（含预发布和构建标签，最长 128 字符）。engines 在 v1 限定为单个 `>=X.Y.Z`，按三个无前导零的整数与当前稳定 Node 版本比较。未知格式拒绝安装。

**事件绑定。** PR1 poll 项的 type 必须为 client.update。targetVersion 必须逐字符匹配 version。releaseDigest 等于规范 manifest **正文**的 SHA-256。事件、清单与本机已验证 trust 的 trustEpoch 必须相同。更新 trust 后须重新签署清单并发布相应活动。同一在线密钥代次内 sequence 必须递增，仅同序号同摘要可幂等重试。根签署更高 keyVersion，轮换或撤销在线密钥时原子清空发行水位，新代次最低序号为 1。只续期、只换根或重放同一 trust 均保留水位。

## 引导、轮换与应急撤销

1. 通过独立可信渠道安装测试基线。在受保护目录调用 `TestReleaseVerifier.bootstrapTestChannel(path)` 一次，验证器从自身模块旁的 `test-release-pins.json` 加载预置的 root、builder 两个 SPKI 公钥。此文件由可信基线打包步骤写入；禁止从待验证成品解包、从事件或 registry 导入信任锚。配置同时固定正整数 rootVersion；更换基线时填入独立核实的根代次。后续仅以 `new TestReleaseVerifier(path)` 重开。重复初始化、缺少预置公钥或状态库损坏时停止。显式传入公钥的构造形式仅用于隔离的协议测试。
2. 机器每次轮询可独立调用 refreshTestTrust，即使没有待更新事件也能接收撤销。downloadTestRelease 在每次下载前也先刷新独立通道；失败或暂停会停止下载。时间均为 Unix 毫秒，以可信机器时钟判断 `issuedAt/publishedAt <= now < expiresAt`。测试上限为 trust 24 小时、manifest 7 天。调短签发时限可缩短遭遇阻断时的撤销延迟；设备首次获知撤销前可能仍接受有效的旧文档。
3. 同根更新由当前根签署，增加 trustEpoch。相同 epoch 只允许相同正文。换发行公钥时增加 keyVersion；同一有效公钥续期保持 keyVersion。已暂停设备可以接受更高 epoch、同一或更高 keyVersion 的新暂停文档，即使中途错过恢复、再次撤销，或同时发生合法的双签切根。正常切根时新根代次必须为当前值加一，由新旧根共同签署同一份新 trust，再对外发布。独立通道为 JSON 对象，含 rotations（按根代次升序排列的双签过渡信封数组）及 current（当前签名 trust 信封）。rotations 保留从支持的最早基线起的每次切根，即使 current 已由新根单签续期。已过期的历史信封只在同一事务内证明逐代交接，必须以未过期的 current 结束才能提交。不能建立连续路径时转人工救援。
4. 在线私钥疑似泄露时停发，独立离线根发布更高 epoch、增加 keyVersion、将离任在线公钥摘要加入 retiredKeys，并将 key 设置为 JSON null。普通换钥同样要求将离任公钥加入此集合。每份根签名覆盖完整集合，发布者对上一份已提交文档检查集合只增不减，使用同一 blob SHA 条件写入整个 trust.json。新装设备首次读取就能拒绝集合中的密钥。刷新 trust 即单独提交撤销；后续下载失败或清单非法也不会恢复旧 key。确认构建来源后，用更高 epoch/keyVersion 发布新的在线公钥，再发行新清单和新事件。已见过并退役的根或在线公钥永久拒绝重新启用。
5. SQLite 写事务串行更新最高 trustEpoch、rootVersion、keyVersion、根/在线公钥、退役记录及当前签名代次的 sequence/摘要。进程重启保留水位。验证失败回滚本次事务。离线机器可继续运行已有健康版本；无法刷新时暂停新安装，缓存文档到期后库本身也会拒绝验证。时钟异常、根失陷、状态库回滚/丢失或历史切根证据缺失时，通过独立 OS/MDM 渠道核验并重新引导。保留故障状态供核查，禁止自动清库重置水位。

## 测试发行交付和下载限制

1. 将独立核实的基线公钥和根代次以 `{"root":"…","rootVersion":1,"builder":"…"}` 放入 fork Actions 变量 `AGY_TEST_PINS`。离线根签署的通道 JSON 放入 `AGY_TEST_TRUST_CHANNEL`。在 fork 的 main 手动运行 **Publish test trust**，它先校验完整历史和最高已发布水位，再通过 GitHub Contents API 的 blob SHA 条件写入专用分支 `test-channel-trust` 的 `trust.json`。此操作可发布续期、轮换或暂停。旧测试信封若缺少 retiredKeys 需核对历史退役记录并重新签发，禁止将未知历史视为空集。发布过程只需公开签名材料，不访问在线签名密钥、npm 或发行资产。客户端默认轮询此分支的独立 raw URL；可见延迟取决于轮询和 CDN 缓存，收到暂停即持久化。操作员应限制发布工作流和通道分支的写入权限。
2. 在线 signer、builder 的 Ed25519 PKCS#8 DER 分别以 Base64 放入测试发布 secrets `AGY_TEST_SIGNER_PKCS8`、`AGY_TEST_BUILDER_PKCS8`，根私钥始终离线。Release 流程读取已经独立发布的通道，运行 `node scripts/build-test-release.mjs <新目录> <通道文件> [原交付目录]`。首次打包生成 artifact.tgz、归档用 release.json 和 event.json，并以清单摘要命名事件及签名材料。控制面采用 Actions 摘要中列出的 `event-<hex>.json`。如 npm 首次发布失败，先独立发布续期 trust，重跑同一版本。重试在一次性数据库里按原签发时刻鉴别原始交付，再于当前时刻校验独立通道、发布水位和新签名。首次与后续每次发行都须在上传前调用 `scripts/reserve-test-release.mjs`，从 test-channel-trust 分支读取通道级 release-watermark.json，按 blob SHA 条件提交已验证的 keyVersion、trustEpoch、sequence、releaseDigest 及根签名正文的 trustDigest。两个发布者抢同一水位时冲突方终止；上传或 npm 失败保留已占水位。相同代次仅允许更高序号或同序号同摘要。已有归档但缺少水位时阻止重试，需从可信发布记录恢复最高水位。原成品及 builder 证明复用，新清单和事件以新摘要追加，npm 发布相同 tgz。归档核验只用于重签，不授权过期安装；需保留能认证原始交付的基线。
3. 客户端从控制面领取事件，以可信预配置目录（以 / 结尾）调用 `downloadTestRelease(verifier, base, event)`。元数据下载最多 64 KiB。tarball 的清单长度必须为 1 到 16 MiB；超过上限时不发起成品请求。客户端检查 HTTP Content-Length，并逐块累计解码后的字节，即使响应省略长度或使用压缩，超过清单长度也会取消流。验签时再次核对实际字节数和摘要。
4. 使用 `node --test test/trusted-release.test.mjs` 可复现交付。它在打包前配置独立客户端，运行与发布工作流相同的打包命令，用回环 HTTP 发布其原始文件，再由预配置客户端验签。固定向量 `test/fixtures/release-vector.json` 由 Python cryptography 的 Ed25519 与标准库独立生成，覆盖三个角色、错误签名域、有效 null 暂停与具有正确签名但不合法的空字符串；文件只含公开材料。

## 发布与撤销的先后顺序

Release 的发布作业与 Publish test trust 使用同一仓库级 Actions 并发组 `test-channel-publish`；测试在组外运行。独占写入从读取当前通道持续至 GitHub 资产和 npm 上传结束。根签名通道的所有写入必须经过该组，分支权限应禁止普通直接推送。占用水位时读取权威分支并逐字段比较完整通道，暂停、更换或过期即停止。每次资产写入及 npm 发布前再核对独立通道和当前预留水位。先完成的撤销会阻止旧发行；已经持锁的发行完成或停止后，排队的撤销才会提交。紧急时取消正在运行的发行并核查已上传的资产，随后确认撤销工作流完成。外部系统已经接收的字节无法撤回。

资产按名称和 GitHub 提供的 SHA-256 对账。先检查所有同名资产，再按顺序补齐缺项：原 tarball、原清单、可由清单重建的原事件，以及按摘要命名的文件。全部匹配时继续 npm 步骤；同名内容不同、缺少远端摘要或资产状态异常时停止，保留已有文件。

## 旧测试通道的一次性条件替换

正常发布始终校验旧状态。只有旧版已签 trust 缺少 retiredKeys 时才适用以下人工迁移，仅限 owner fork 的测试通道。

1. 暂停触发 Release 和 Publish test trust，禁用其定时或外部写入入口，待运行及排队任务全部结束。在迁移窗口仅保留一名授权写入者。记录 `test-channel-trust` 分支提交、`trust.json` 的原始字节、Contents API 返回的 **blob SHA**、当前发行水位，以及可信基线根和 builder 指纹。
2. 在隔离环境，从独立固定的旧根与 builder 开始，使用对应旧协议的已审计验证器核对历次已发布信封和双签切根；历史文档按各自签发时刻验证，仅作为审计证据。逐次对照分支历史、离线根签发记录及撤销记录，登记每个离任在线公钥的 SPKI DER SHA-256，包括暂停前和普通换钥前的签名者。检查根、在线密钥代次及 epoch 无回退。证据有缺口、当前密钥在退役集中或根可信性存疑时停止迁移并走独立救援。
3. 离线根重新签发更高 trustEpoch 的当前文档，保留原来的根、rootVersion、keyVersion、在线公钥或 null 暂停状态，填入排序且完整的 retiredKeys。核对新文档有效期。老式过渡信封也不满足新 schema 时，经可信基线分发渠道独立固定已核实的当前根及其代次；保留现有设备水位。记录旧 blob SHA、新文档 SHA-256、签发和审批证据。
4. 在仅含可信公钥的干净 checkout 配置测试 pins，将候选通道设为 `AGY_TEST_TRUST_CHANNEL`，运行 `node scripts/publish-test-trust.mjs candidate.json` 验证候选完整签名链。此命令仅写本地候选文件。人工核对步骤 2–3 的新旧状态后，用预先记录的旧 blob SHA 在 Contents API 执行一次条件替换，提交消息包含旧 blob SHA 和审批记录标识。例如：

   ```bash
   gh api -X PUT repos/ilimit-dev/agy-family/contents/trust.json \
     -f branch=test-channel-trust -f sha="$reviewed_old_blob_sha" \
     -f message="chore: 迁移测试信任 $reviewed_old_blob_sha ($approval_ref)" \
     -f "content=$(openssl base64 -A -in candidate.json)" --silent
   ```

5. 条件写冲突时终止，重新审计变化；禁止直接重取 SHA 后重试。成功后从分支回读实际字节与候选逐字节比较，用新基线和已有客户端状态分别刷新，核对同一 epoch、退役集、暂停状态以及原发行水位。归档提交和验证结果，再恢复正常工作流。此流程不删除旧文件、不初始化空水位，后续续期继续走正常的前态校验。

## 威胁边界与生产决策

签名防止控制面、registry 或传输层单独替换成品。独立 builder 签名绑定包、版本、来源和压缩字节。本地演练使用隔离的模拟来源，Actions 发布时检查 fork 仓库身份。测试 builder 与在线 signer 同属同一发布任务，尚未实现独立构建机隔离或 npm/Sigstore 证明校验。控制面冻结、阻断刷新和延迟到期内的更新仍然可能。SQLite 依赖受保护的本地目录、可信时钟和可信验证进程，无法独立发现整个数据库快照被恢复或特权宿主被攻陷。

**上线前待 owner 决定**：生产离线根的保管与阈值，在线 KMS/HSM 与访问策略，备份保管和恢复演练，撤销责任人与响应时限，生产发行仓库和独立构建身份证明（含 builder 根轮换），生产新鲜度和离线转人工期限。当前测试策略和公钥不可作为生产信任锚。OS 救援、安装与版本切换由平台切片实现。
