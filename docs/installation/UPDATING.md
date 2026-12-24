# 更新 RWKV Deep Research

先备份 `.env.local` 和应用数据。确认本地修改已保存，然后在仓库根目录更新当前分支。

```sh
git pull --ff-only origin main
docker compose --env-file .env.local -f compose.rwkv.yaml up -d --build
docker compose --env-file .env.local -f compose.rwkv.yaml ps
```

源码部署请按[部署指南](../../README.md#部署指南)重新安装锁定的依赖、构建并重启。打开 `/rwkv`，提交问题并导出 PDF，确认搜索和浏览器依赖正常。
