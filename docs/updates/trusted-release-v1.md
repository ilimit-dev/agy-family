# 可信发行 v1（测试密钥）

PR2 提供安装前验证库。运行 `node --test test/trusted-release.test.mjs` 可在 Linux/macOS 使用 Node ≥22.13、npm 和 tar 完成演练。现有 CI 的 `npm test` 也会打包当前 checkout、读取包内 package.json、签名、启动回环 HTTP registry、下载并验证实际 tgz。成功返回经过验证的字节副本。机器 updater 应直接暂存这些字节，禁止根据 URL 再次下载后安装。

## 签名和字段

三种签名均为 Ed25519。公钥编码为 DER SPKI 的标准带填充 Base64，签名是 64 字节的标准 Base64。签名输入为 ASCII 前缀 `agy-family/v1/`、角色名（trust、manifest 或 build）、单个 LF，随后是规范正文的 UTF-8 字节。信封为 `{body,signature}`，切根信封另带 previousSignature。

正文只接受下表的全部字段。所有字段名为 ASCII。字段名按码元升序排列，字符串按 ECMAScript JSON.stringify 转义，紧凑 JSON 无 BOM、空白和末尾换行。数值只允许正安全整数，十进制编码。签名针对解码后的规范正文；外层传输格式不参与摘要。实现方应使用同一个解码结果进行验签和字段判断。SHA-256 一律编码为 `sha256:` 加 64 位小写 hex。

| 正文 | 字段与语义 |
| --- | --- |
| trust | schemaVersion=1、trustEpoch、issuedAt、expiresAt、rootVersion、root、keyVersion、key。root/key 为公钥。key 为空字符串表示暂停全部发行。 |
| manifest | schemaVersion=1、packageName、version、repository、tarballSha256（压缩成品）、length（字节数）、engines、publishedAt、expiresAt、sequence、keyId（在线 SPKI DER 摘要）、trustEpoch。 |
| build | schemaVersion=1、repository、packageName、version、engines、tarballSha256。独立测试 builder 对从打包结果读取的包身份、压缩字节和模拟源仓库作证。 |

仅接受包 agy-family 和本 fork 的规范仓库地址 https://github.com/ilimit-dev/agy-family 。version 使用与控制面共享的精确 SemVer（含预发布和构建标签，最长 128 字符）。engines 在 v1 限定为单个 `>=X.Y.Z`，按三个无前导零的整数与当前稳定 Node 版本比较。未知格式拒绝安装。

**事件绑定。** PR1 poll 项的 type 必须为 client.update。targetVersion 必须逐字符匹配 version。releaseDigest 等于规范 manifest **正文**的 SHA-256。事件、清单与本机已验证 trust 的 trustEpoch 必须相同。更新 trust 后须重新签署清单、递增 sequence、重新发布相应活动。sequence 是整个测试发行通道的全局递增序号，跨密钥保留；仅同序号同摘要可幂等重试。

## 引导、轮换与应急撤销

1. 在受保护的状态目录显式创建 `new TestReleaseVerifier(path, {bootstrap: {root,builder}})`。两个公钥通过可信测试夹具带入。初始根代次为 1。之后仅以 path 重开；重复初始化、数据库损坏或缺失时停止。每个测试运行新建隔离目录和三对内存密钥，结束后销毁。私钥不写文件、不输出、不传给 registry。生产入口没有测试引导开关。
2. 每次安装前从预配置源取得最新 trust，先调用 refresh，再调用 verifyRelease。时间均为 Unix 毫秒，以可信机器时钟判断 `issuedAt/publishedAt <= now < expiresAt`。测试上限为 trust 24 小时、manifest 7 天。调短签发时限可缩短遭遇阻断时的撤销延迟；设备首次获知撤销前可能仍接受有效的旧文档。
3. 同根更新由当前根签署，增加 trustEpoch。相同 epoch 只允许相同正文。换发行公钥时增加 keyVersion；同一公钥续期保持 keyVersion。正常切根时新根代次必须为当前值加一，由新旧根共同签署同一份新 trust，再对外发布。离线跨越多次切根的设备依次验证仍在有效期内的过渡文档。不能建立连续路径时转人工救援。
4. 在线私钥疑似泄露时停发，独立离线根发布更高 epoch、增加 keyVersion 并清空 key。刷新 trust 即单独提交撤销；后续下载失败或清单非法也不会恢复旧 key。确认构建来源后，用更高 epoch/keyVersion 发布新的在线公钥，再发行新清单和新事件。已见过并退役的根或在线公钥永久拒绝重新启用。
5. SQLite 写事务串行更新最高 trustEpoch、rootVersion、keyVersion、根/在线公钥、退役记录及全局 sequence/摘要。进程重启保留水位。验证失败回滚本次事务。离线机器可继续运行已有健康版本；无法刷新时暂停新安装，缓存文档到期后库本身也会拒绝验证。时钟异常、根失陷、状态库回滚/丢失或历史切根文档过期时，通过独立 OS/MDM 渠道核验并重新引导。保留故障状态供核查，禁止自动清库重置水位。

## 威胁边界与生产决策

签名防止控制面、registry 或传输层单独替换成品。独立 builder 签名绑定包、版本、来源和压缩字节。演练的来源标识是本地模拟声明，三个角色在同一测试进程中生成；它只验证协议，不提供真实构建机隔离或 npm/Sigstore 身份证明。控制面冻结、阻断刷新和延迟到期内的更新仍然可能。SQLite 依赖受保护的本地目录、可信时钟和可信验证进程，无法独立发现整个数据库快照被恢复或特权宿主被攻陷。

**上线前待 owner 决定**：生产离线根的保管与阈值，在线 KMS/HSM 与访问策略，备份保管和恢复演练，撤销责任人与响应时限，生产发行仓库和独立构建身份证明（含 builder 根轮换），生产新鲜度和离线转人工期限。当前测试策略和公钥不可作为生产信任锚。OS 救援、安装与版本切换由平台切片实现。
