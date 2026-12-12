# 同济失物招领

<div align="center"><img alt="Tests: Node test suite" src="https://img.shields.io/badge/tests-node%20test-blue"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green"><img alt="Version: 1.0.0" src="https://img.shields.io/badge/version-1.0.0-lightgrey"><img alt="Language: JavaScript" src="https://img.shields.io/badge/language-JavaScript-orange"></div>

[同济失物招领](https://lost.hachile.org/) 是同济学生搭建的校园失物招领平台。丢了东西可以查找招领、发布寻物启事，捡到物品可以给失主留言。八种语言共用一份启事列表。

[简体中文](https://lost.hachile.org/) / [繁體中文](https://lost.hachile.org/fz/) / [English](https://lost.hachile.org/en/) / [日本語](https://lost.hachile.org/ja/) / [한국어](https://lost.hachile.org/ko/) / [Deutsch](https://lost.hachile.org/de/) / [Français](https://lost.hachile.org/fr/) / [Italiano](https://lost.hachile.org/it/)

## 目录

- [查找与发布](#查找与发布)
- [管理码和数据保留](#管理码和数据保留)
- [本地运行](#本地运行)
- [接口](#接口)
- [部署](#部署)
- [参与维护](#参与维护)
- [许可证](#许可证)

## 查找与发布

假设你在嘉定校区图书馆丢了一个蓝色帆布包。

1. 在「信息大厅」选择「嘉定校区」「箱包」「失物招领」，搜索「图书馆」。
2. 如果有人捡到，打开详情并申请认领，描述只有失主知道的细节，留下联系方式。留言和联系方式仅向提交者和启事发布者显示。
3. 没找到时，选择「我丢了东西」，填写日期、地点和物品特征。详情页推荐同校区、同分类的另一类启事，拾获日期范围为丢失前一天到丢失后 14 天。
4. 回到「我的发布」查看收到的线索，核对特征后线下交接，再标记「已找回」或「已归还」。网站没有邮件或短信通知。

切换语言时会保留筛选条件。站点翻译界面、校区与分类，保留用户发布的原文。请勿在公开内容中填写姓名、学号或联系方式。证件卡类禁止上传照片，其他分类的照片在浏览器内重新编码后上传。

## 管理码和数据保留

- 点公开启事旁的星标后，可在[我的收藏](https://lost.hachile.org/#saved)回看。访客收藏只保存在当前浏览器的 `tongji-lost-stars-v1`。登录 [UniGun](https://unigun.hachile.org/) 后可跨设备同步新收藏，并手动导入本机收藏。退出本站后会恢复显示访客收藏。
- 仅将公开启事编号作为收藏内容同步到 UniGun。管理码、启事正文、照片、线索与联系方式不参与同步。启事下架后，可在收藏中移除失效记录。登录账号不会授予启事管理权限。
- 浏览器把随机生成的 256 位管理码保存在 `localStorage` 的 `tongji-lost-key-v1` 中。服务器保存其 SHA-256 摘要。换设备或清除浏览器数据前，请在「我的发布」中复制管理码并妥善保管。导入会切换当前身份，原管理码丢失后无法找回。
- 启事公开展示 30 天。发送者可以撤回线索。线索和联系方式保存在 D1 中，由接口控制访问权限，未做端到端加密。
- 解决启事会移除公开记录并删除照片和线索。发布者还可彻底删除启事。到期数据立即停止展示，定时任务每天清理过期记录。

## 本地运行

需要 Node.js 24 或更高版本和 npm。在项目根目录运行以下命令。

```sh
npm ci
npm run build
npm run db:local
npm test
npm run dev
```

访问 [本地首页](http://127.0.0.1:18873/)，用两个独立浏览器配置分别测试发布和认领。开发服务器使用本机 D1。自动化测试使用内存 SQLite 并检查八种语言页面，不会向线上发布数据。

本地联调账号时，在 `http://localhost:18787/` 启动 UniGun，再用以下命令启动本站并访问 `http://localhost:18795/#saved`。默认开发地址支持访客收藏。

```sh
npx wrangler dev --local --ip 127.0.0.1 --port 18795 --inspector-port 19795 --assets ./docs --var SITE_ORIGIN:same-origin
```

- `translations/*.json` 和 `scripts/page.html` 是界面源文件。修改后运行 `npm run build` 生成 `docs/` 下八个入口。
- `docs/app.js` 和 `docs/style.css` 负责浏览器交互与排版。`docs/shared.js` 定义分类、校区、上海日期和匹配规则。
- `worker/index.js` 提供 API 与定时任务，`worker/migrations/` 存放 D1 迁移。

## 接口

线上 API 前缀为 `https://lost-api.hachile.org/api`。私有读取和写入使用 `Authorization: Bearer <管理码>`，写入和预检请求需要配置允许的 `Origin`。带请求体的操作使用 JSON。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/posts` | 读取有效启事，不返回联系方式或管理凭据 |
| GET | `/posts/:id/photo` | 读取有效启事的 JPEG 照片 |
| GET | `/mine` | 读取本人的启事、收到和发出的线索 |
| POST | `/posts` | 创建启事，客户端生成 UUID v4 |
| PATCH | `/posts/:id` | 由发布者编辑，或提交 `{"close":true}` 结束启事 |
| DELETE | `/posts/:id` | 由发布者删除启事和关联线索 |
| POST | `/posts/:id/clues` | 发送线索和联系方式，每个身份对一条启事最多保留一条线索 |
| DELETE | `/clues/:id` | 由发送者撤回线索 |

## 部署

1. GitHub Pages 使用 `main` 分支的 `/docs`，自定义域名由 `docs/CNAME` 指定。提交生成后的八个 HTML 入口及其静态资源。
2. 后端使用 Cloudflare Workers 和 D1。自行部署时先创建独立数据库，在 `wrangler.jsonc` 中替换数据库名称与 ID、Worker 名称、域名及允许的前端来源，同时修改 `package.json` 中迁移命令的数据库名称、前端 API 地址和页面域名。
3. 在目标账号完成 Wrangler 登录并核对部署目标后，运行 `npm run db:remote` 和 `npm run deploy`。`DB` 绑定负责数据，`WRITES` 限制写入频率，过期清理任务在每天 UTC 19:17 运行。

## 参与维护

欢迎通过 [Issues](https://github.com/GPDdev/lost.hachile.org/issues) 报告问题。请附语言路径、浏览器版本和复现步骤，并删去管理码、联系方式与证件信息。新增界面文案时同步八份翻译，重新构建后运行 `npm test`。

## 许可证

项目使用 [MIT 许可证](LICENSE)。图标集中的 Lucide 和 Feather 图标使用各自的[第三方许可证](docs/assets/LUCIDE-LICENSE)。
