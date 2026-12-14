# 旅行手帳 TabiNote

## 開發
```bash
npm install
npm run dev       # 本機開發（http://localhost:5173）
npm run build     # 打包到 dist/
npm run preview   # 預覽打包結果
```

## 專案結構
| 路徑 | 說明 |
|---|---|
| `index.html` | 頁面骨架（只有標記與字型連結） |
| `src/main.js` | 主程式：Firebase、狀態、畫面渲染 |
| `src/lib/constants.js` | 常數：分類、狀態、角色、圖示、Firebase 設定 |
| `src/lib/utils.js` | 純函式：跳脫、日期、時間衝突、交通時間、路線連結 |
| `src/lib/room-currency.js` | 房間幣別與費用換算 |
| `src/lib/{category,labels,allowed-days,backup}.js` | 分類正規化、標籤、可編日期摘要、備份工具 |
| `src/styles/main.css` | 自訂樣式 + Tailwind |
| `firestore.rules` | Firestore 規則（需在 Firebase 主控台或 CLI 部署，不會隨網站生效） |
| `scripts/cleanup-legacy-emails.js` | 舊房間 Gmail 清理（在自己電腦執行，勿上傳金鑰） |

## 部署到 GitHub Pages
1. GitHub 專案 → Settings → Pages → Source 選 **GitHub Actions**。
2. 推送到 `main`，`.github/workflows/deploy.yml` 會自動建置並發布。
3. 到 Firebase Authentication → Settings → Authorized domains，加入 `帳號.github.io`。
