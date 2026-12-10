# 萊特兄弟飛行研究所 Wright Brothers Flight Institute

讓國小五、六年級學生探索飛行科學的互動學習平台：認識萊特兄弟、區分觀察與推論、
紙飛機設計實驗、創意飛行挑戰、學習反思，加上 Gemini AI 科學導師與教師管理後台。

- 正式網站（前端，GitHub Pages）：https://hsiangbro666.github.io/wright-flight-institute/
- GitHub Repository：https://github.com/Hsiangbro666/wright-flight-institute

## 架構

```
學生/教師瀏覽器
  ├─ 前端：index.html / app.js / style.css / config.js（GitHub Pages 靜態網站）
  └─ API ：server/index.js（Node 18+，只用內建模組，部署在 Render）
            ├─ Supabase Postgres（正式資料庫，經 PostgREST，service_role key 只放在後端）
            └─ Google Gemini API（金鑰只放在後端環境變數）
```

- 學生以「班級代碼＋姓名/暱稱＋座號＋自設 4 位 PIN」登入，同一組資料在任何裝置
  都能找回同一份雲端進度（唯一識別碼 UUID）。學習紀錄存在雲端資料庫，
  `localStorage` 只保存登入 token 與離線草稿，不是正式紀錄。
- 教師以 Email＋密碼註冊/登入（密碼以 scrypt 雜湊保存），只能管理自己的班級與學生。
- 學生與教師權限在後端逐一檢查；學生 token 無法呼叫教師 API，
  教師也看不到其他教師的班級。
- AI 導師由後端呼叫 Gemini，學生姓名/班級不會傳給 Gemini；
  有請求頻率限制、長度限制與錯誤處理。互動摘要（截斷、無個資）會存下來供教師查看。
- 若後端未設定 Supabase 環境變數，會自動改用本機 JSON 檔（`server/data/db.json`）
  作為開發/展示備援，`/api/health` 會顯示 `db: "local-json-fallback"`。
  **備援模式不是雲端同步**，正式使用請務必完成 Supabase 設定。

> 註：`public/` 是舊版檔案的副本，目前正式網站使用 repo 根目錄的檔案；
> 之後確認不需要後可刪除 `public/`，避免混淆。

## 本機執行

```bash
node server/index.js        # http://localhost:3000（同時提供前端與 API）
npm test                    # smoke test：教師/學生/班級/進度/CSV/權限/AI 無金鑰錯誤
```

本機若要測 AI 與資料庫，先設定環境變數（見 `.env.example`）再啟動。

## 正式部署步驟（需要帳號持有者操作）

### 1. Supabase 資料庫（約 5–10 分鐘）
1. 到 https://supabase.com 建立新專案（免費方案即可）。
2. 左側 **SQL Editor** → 貼上 `supabase/schema.sql` 全部內容 → **Run**。
   （會建立 teachers / classes / students / progress / ai_interactions，
   並啟用 RLS 且不開放 anon 存取——瀏覽器永遠不直接連資料庫。）
3. **Project Settings → API** 複製：
   - `Project URL` → 之後填入 Render 的 `SUPABASE_URL`
   - `service_role` key → 之後填入 Render 的 `SUPABASE_SERVICE_ROLE_KEY`
     ⚠️ service_role key 權限很大，**只能放在 Render 環境變數**，
     不可寫進程式碼、GitHub 或前端。

### 2. Gemini API 金鑰（約 5 分鐘）
1. 到 https://aistudio.google.com/apikey 用 Google 帳號建立 API key。
2. 之後填入 Render 的 `GEMINI_API_KEY`（同樣不可進 GitHub/前端）。
3. 模型預設 `gemini-2.5-flash`，可用 `GEMINI_MODEL` 環境變數更改。

### 3. Render 後端（約 10–15 分鐘）
1. 到 https://render.com 用 GitHub 帳號登入，**New → Blueprint**，
   選擇這個 repository（會讀取 `render.yaml`），或 **New → Web Service** 手動設定：
   Build Command 留空/`echo ok`，Start Command 填 `node server/index.js`。
2. 在 **Environment** 填入：`GEMINI_API_KEY`、`SUPABASE_URL`、
   `SUPABASE_SERVICE_ROLE_KEY`、`TEACHER_SETUP_CODE`（自己想一組教師註冊代碼，
   只告訴老師，避免學生亂註冊教師帳號）。`SESSION_SECRET` 由 Blueprint 自動產生；
   手動建立時請自己填一串長隨機字串。`ALLOWED_ORIGINS` 已預設 GitHub Pages 網域。
3. 部署完成後打開 `https://你的服務.onrender.com/api/health`，
   確認 `db: "supabase"`、`ai: "configured"`。
   （免費方案閒置會休眠，第一次開啟可能要等約 1 分鐘喚醒。）

### 4. 前端連接後端（約 2 分鐘）
1. 編輯根目錄 `config.js`，把 `API_BASE_URL` 改成 Render 網址，例如
   `API_BASE_URL: "https://wright-flight-institute-api.onrender.com"`。
2. commit 並 push 到 GitHub，GitHub Pages 會自動更新，
   網址維持 https://hsiangbro666.github.io/wright-flight-institute/ 。

## 使用方式

- **教師**：網站右上切換「我是老師」→ 用註冊代碼註冊 → 建立班級 →
  把 6 碼加入代碼給學生 → 在後台看全班完成率、每位學生的作答/飛行數據/
  創意設計/反思/AI 互動摘要，並可匯出 CSV（可用 Excel 開啟）。
- **學生**：輸入班級代碼、姓名或暱稱、座號（選填）、自設 4 位 PIN →
  依序完成五關，進度自動存到雲端；右下角隨時可開啟 AI 科學導師。

## 安全注意事項

- 所有金鑰（Gemini、Supabase service_role、SESSION_SECRET）只放在 Render 環境變數。
- `.env` 與 `server/data/` 已列入 `.gitignore`，不要強制加入版控。
- 學生只需要姓名或暱稱，請勿要求學生輸入身分證、地址、電話等敏感個資；
  AI 對話也已提醒學生不要輸入個資，且姓名/班級不會傳給 Gemini。
- 教師註冊代碼請妥善保管；若外流，改 Render 的 `TEACHER_SETUP_CODE` 即可。
