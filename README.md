# 雅思阅读错题本

入口为 GitHub Pages 的 `/reading/`。已有用户用四组恢复密钥登录。新用户先从学校报告导入，再领取账号，阅读并同意协议。错题、漏题、已答对的题目和复习进度按账号保存。已有复习界面的「今日」「选题」、原文、笔记和备份可继续使用。

## 部署

1. 在本工具专用的 Supabase 项目中打开 Authentication → Sign In / Providers。在 User Signups 区域启用 Allow new users to sign up，关闭 Confirm email 并保存。向下滚到 Auth Providers，确认 Email provider 已启用。工具用随机密钥派生内部登录标识，用户无需提供邮箱。此项目中的注册都会经过首次导入校验。
2. 在本地项目执行 `node scripts/seed-reading.mjs`，生成 `.private/sql-editor-setup/`。在项目 SQL Editor 按编号逐份运行 `00-schema.sql`、`01-data.sql` 至 `11-data.sql`。每次先清空编辑区，再粘贴当前文件的完整内容并运行，看到 complete 后继续下一份。每份约 180 KB 以内，最后应显示 articles 为 59、questions 为 789。可重复执行，失败后可重跑当前文件。合并文件超过 SQL Editor 大小上限时使用这些分批文件。
3. `00-schema.sql` 创建表、RLS、首次建号触发器、采集和进度写入函数。Data API 需要启用并暴露 public。reading_private 保持私有。种子文件只送入数据库。
4. 在本目录创建 `.env.local`，填入下面两项。取值来自项目的 Connect / API Keys，使用 Publishable key。旧项目的 anon JWT 也可继续使用。
5. 在本目录安装 package.json 依赖后运行 `npm run build`。将 `dist/` 的内容部署到现有用户站点根目录，保留其他不属于本工具的页面。正式切换前先完成下方双账号验收，旧站点用户可先导出复习进度。
6. 在 GitHub 确认仓库所有者的套餐支持私有仓库 Pages 后，再在仓库 Settings → General → Change visibility 转私有。转私有影响整个个人主页。GitHub Free 会自动下线站点。[GitHub 官方说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)

```dotenv
VITE_SUPABASE_URL=https://PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

## 安装与使用

在桌面浏览器显示书签栏，将复习入口上的「采集雅思阅读报告」拖入书签栏。登录 `tsinglantssa-stu.1course.cn` 后在学校首页点一次书签。书签读取当前账号在「考试列表」和「作业列表」里能查看的已批阅雅思阅读报告，核对分页后显示报告数和题数。也可在单份成绩报告页点书签，只导入这一份。已经拖入旧书签的用户需要从新版重新安装一次。

书签源代码位于 `src/lib/collector.js`，页面在 `src/main.tsx` 生成可拖拽的完整书签。先核对预览题数。首次导入时选择「第一次导入」并创建账号。复制恢复密钥，勾选使用协议后继续导入整批。复制密钥后仍停留在当前步骤。把密钥保存在密码管理器，换设备时用同一串密钥登录。未完成时可继续导入，已保存的报告会保留。

已开通账号的用户在导入窗口用已有密钥登录，确认后更新个人记录。重新导入同一报告不会增加一套重复错题。题库尚未收录的版本会保留原作答，待管理员按新版本补录后显示。更换设备后可在复习页点「同步」恢复已有笔记和进度；首次选择版本后后续修改自动同步。旧个人版的云存档可以先导出，再在新账号导入相应报告后，通过复习页更多菜单导入备份。

## 数据与权限

| 表 | 内容与访问规则 |
| --- | --- |
| reading_questions | 以学校题号、版本为主键，收录题干、标准答案、解析、定位和有依据的同义替换。用户只能读取自己已导入的题目版本。 |
| reading_articles | 原文按文章编号去重，仅允许读取本人报告相关的文章。 |
| reading_answers | 以 user_id、报告号、学校题号为主键，存作答、校方判分和版本。RLS 限本人，并检查协议。 |
| reading_consents | 每个用户的协议版本和由数据库生成的接受时间。 |
| reading_progress | 以 user_id 隔离的加密笔记、进度、计划快照。revision 防止两台设备互相覆盖。 |
| reading_private.enrollments | 首次导入暂存。领取凭证由复习站点生成；学校页面只取得其摘要。认领时在建号事务中迁入个人表。到期不能领取；后续暂存时清除到期行。 |
| reading_private.tickets | 已有账号发起的单次写入许可，最长五分钟，绑定用户和这一次报告的内容摘要。 |

仅管理员通过 SQL 填写共享题库。书签仅传题号、版本、报告号、作答、状态和分数。学校凭据只用于同源读取，不进入复习站。恢复密钥和 Supabase 用户会话留在复习站，书签使用项目公开 key 和单次许可直写。所有表均启用 RLS。私有函数以固定 search_path 运行，匿名角色只能调用受限的首次暂存和导入 RPC。

此模式能挡住空注册和误点注册。报告是由用户浏览器提交的，无法独立证明它确实来自学校；正式运营中仍需关注注册量、限流和数据库配额。

## 测试清单

1. **执行**。在安装页面单击安装链接，只应看到拖拽提示。登录后在学校首页点书签，应出现整批读取确认。在成绩报告页点书签，应出现单份读取确认。其他域名提示先打开学校学生端。
2. **读取**。用包含多页考试列表和混合批阅作业的账号核对预览报告数和题数。未批阅的篇目应跳过，同一报告只列一次。分页缺失时应报错。保持学校和复习两个窗口打开。
3. **写入**。先在本机跑下面的自动检查，再用测试项目做真实浏览器测试。首次暂存成功后领取密钥；直接空注册、重复领取或超时领取应失败。已有用户导入后，核对作答、判分和共享解析。再次导入后行数应保持一致。关闭页面并在另一设备用同一密钥恢复。
4. **隔离**。用两个独立浏览器配置创建 A、B。签约前不能读复习数据。两人导入同一题后，公共题库仍只有一份，两人的作答可不同。B 查询 A 的个人行应返回空，不能覆盖 A 的笔记。匿名访问个人表应被拒绝。所有阶段都保留生产 RLS。
5. **失败恢复**。拒绝弹窗、断开网络或模拟一次写入响应丢失，再次导入后核对没有重复。若脚本完全不运行，检查 CSP 是否阻止 javascript 书签。若能读取但写入失败，检查学校页的 connect-src、跨域预检和 Supabase 状态。两端均使用 HTTPS。学校 CSP 阻断时，替代方案为浏览器扩展，content script 读取当前报告，由获得本项目主机权限的 extension background 执行上传。

```sh
node scripts/seed-reading.mjs
npm install --prefix .private/sql-check --no-save --no-package-lock @electric-sql/pglite@0.3.14
node scripts/check-members.mjs
node scripts/check-member-ui.mjs
npm run build
```

本地隔离测试使用实际 PostgreSQL 引擎、真实角色切换、学校报告样本，并模拟浏览器消息和 HTTP。它不验证学校实时 CSP、Supabase 托管 Auth 或现场网络配置。

## 免费项目暂停

连续七天真实数据库活动较少时，Supabase 可能暂停免费项目。用户打开复习时查询个人作答和题库，导入或同步笔记时写入数据库，这些都属于真实活动。仅访问静态首页不会查询数据库。收到暂停通知时，在 Supabase Dashboard 选择项目并点击 **Resume project**，待项目恢复后重新打开复习或导入报告。[Supabase 项目暂停说明](https://supabase.com/docs/guides/platform/free-project-pausing)
