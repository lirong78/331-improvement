# 331 改善平台 · Supabase + GitHub Pages 部署说明

零服务器、免费公网访问。前端放 GitHub Pages，数据库和照片放 Supabase。

---

## 一、创建 Supabase 项目

1. 打开 https://supabase.com ，用 GitHub / Google / 邮箱登录
2. 点 **New project**
   - Name：`331-improvement`
   - Database Password：设置一个强密码并**保存好**
   - Region：选 **Southeast Asia (Singapore)** 或 **Northeast Asia (Tokyo)**（离你近）
   - Plan：Free
3. 等待 1–2 分钟创建完成
4. 左侧菜单 **SQL Editor** → **New query**
5. 打开本项目里的 `schema.sql`，全选复制，粘贴进去 → 点 **Run**
6. 左侧 **Storage** → 确认出现 **photos** 桶，且是 **Public**
7. 左侧 **Project Settings → API**，复制两个值：
   - **Project URL**（形如 `https://xxxx.supabase.co`）
   - **anon public** key（很长的一串）

---

## 二、填写前端配置

打开 `config.js`，把两个值填进去：

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://你的项目.supabase.co",
  SUPABASE_ANON_KEY: "你的 anon public key",
  PHOTO_BUCKET: "photos"
};
```

> anon key 是公开给前端用的，可以放在 GitHub；**绝对不要**把 `service_role` key 写进来。

---

## 三、创建 GitHub 仓库并发布 Pages

1. 打开 https://github.com → **New repository**
   - Repository name：`331-improvement`
   - 选 **Public**（免费 Pages 需要公开仓库）
   - 点 **Create repository**
2. 把以下文件/目录上传到仓库根目录（保持结构）：
   ```
   index.html
   config.js
   schema.sql
   DEPLOY-SUPABASE.md
   static/style.css
   static/app.js
   ```
3. 仓库页 → **Settings → Pages**
   - Build and deployment → Source：**Deploy from a branch**
   - Branch：**main**，目录选 **/ (root)** → **Save**
4. 等 1–2 分钟，页面会显示访问地址：
   ```
   https://你的GitHub用户名.github.io/331-improvement/
   ```

---

## 四、测试

1. 打开上面的 GitHub Pages 地址
2. 填报一条改善，上传前后照片，提交
3. 切到「榜单」，选择周度/月度、分厂，确认能看到数据
4. 照片能正常显示（说明 Storage 上传/读取成功）

---

## 五、免费额度与注意

- Supabase 免费版：数据库约 500MB、Storage 约 1GB
- **免费项目连续 7 天无访问会暂停**；登录 Supabase 控制台点 Restore 即可恢复
- GitHub Pages 免费版要求仓库公开（代码可见；anon key 本来就是公开的）
- 当前 v1 是匿名可填报/可浏览：拿到链接的人都能提交和查看
- 管理端（维护分厂/模块、评分、BA/Excel 导出）暂未包含，后续可加

---

## 六、以后要加的功能

- 管理端（Supabase 邮箱密码登录 + RLS）
- 评分窗口、打分明细
- Excel（含照片）和 BA 一页纸导出（浏览器端生成）
- 现有 8 条数据与照片迁移到 Supabase

需要时告诉我，我继续加。
