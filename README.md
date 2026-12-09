# 拍立得 · 在线模板工坊（完整版）

公共素材墙 + 个人头像标识。所有人上传的人物图 / 贴图全站可见，右下角自动打上传者的头像徽标 + 昵称，只能删自己的。

- 网站原思路来源：civitai 的 **托卡罗大后**
- 网站作者：**梦羽逐风**

## 部署到 Render（免费，永久固定网址）

1. 打开 https://dashboard.render.com → **New +** → **Web Service**
2. 连接这个 GitHub 仓库
3. 配置：
   - **Runtime**: Node
   - **Build Command**: `npm install`（本项目零依赖，会秒过）
   - **Start Command**: `node server.js`
   - **Instance Type**: Free
4. **Advanced** → 加环境变量：
   - `PORT` = `10000`（Render 其实会自动注入，可不填）
   - `SECRET` = 随便一串随机长字符串（令牌签名用，必填）
   - `DATA_DIR` = `/tmp/data`（Render 免费档磁盘只读，必须指向 /tmp）
5. 点 **Create Web Service**，等 2 分钟，得到固定网址 `https://xxx.onrender.com`

## 注意

- Render 免费档 15 分钟无人访问会休眠，第一次打开要等 30 秒左右
- 免费档 `/tmp` 里的数据在服务重启后会清空（图片会丢）
- 要数据永久保存：升级付费 + 挂 Persistent Disk，或把 `DATA_DIR` 换成外部存储

## 本地跑

```bash
node server.js
# http://127.0.0.1:3000
```

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| POST | `/api/join` | `{name}` → token + 头像 hash |
| GET | `/api/gallery` | 全站素材墙 |
| POST | `/api/upload` | 上传（dataURL） |
| DELETE | `/api/upload/:id` | 删自己的图 |

单图 ≤ 9MB，支持 png/jpeg/webp/gif，校验文件头。素材墙最多 5000 张。
