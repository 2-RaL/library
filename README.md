# Elektron kitabxana

React və Vite kataloqu və admin panelini qurur. Express eyni domen üzərindən səhifələri, API-ni və sənədləri təqdim edir. Hostinger-də kataloq məlumatları və yüklənən fayllar MySQL-də saxlanılır. Lokal sınaqda MySQL ünvanı boş buraxılarsa, SQLite istifadə olunur.

## Lokal işə salma

Node.js 24 seçin. Node.js 22.13 və sonrakı 22.x versiyaları da dəstəklənir.

1. `.env.example` faylının surətini `.env` adı ilə saxlayın.
2. `ADMIN_EMAIL`, `ADMIN_PASSWORD` və `SESSION_SECRET` dəyərlərini yazın. Şifrə ən azı 12 simvol olmalıdır. Sessiya açarı üçün terminalda `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` əmrindən istifadə edə bilərsiniz.
3. Aşağıdakı əmrləri qovluğun kökündə icra edin.

```sh
npm ci
npm run build
npm start
```

Kataloq `http://localhost:3000/`, admin paneli `http://localhost:3000/admin` ünvanındadır. Lokal məlumatlar `.data/library.sqlite` faylında saxlanılır.

## Git vasitəsilə Hostinger-ə yayımlama

ZIP-i açın və `package.json` olan qovluğu Git deposunun kökü kimi istifadə edin. Boş GitHub və ya GitLab deposu yaradıb onun ünvanını aşağıdakı əmrə daxil edin.

```sh
git init -b main
git add .
git commit -m "Elektron kitabxananın ilkin versiyası"
git remote add origin <GIT_DEPOSUNUN_UNVANI>
git push -u origin main
```

Hostinger hPanel-də əvvəlcə MySQL bazası və istifadəçisi yaradın. Sonra **Websites → Create site → Web App → Import your Git repository** yolunu izləyib deponu və filialı seçin.

| hPanel sahəsi | Dəyər |
| --- | --- |
| Framework preset | Express |
| Runtime | Node.js |
| Node version | 24.x |
| Root directory | Deponun kökü |
| Branch | `main` |
| Package manager | npm |
| Build command | `npm run build` |
| Entry file | `server.js` |
| Output directory | Sahə göstərilirsə `dist` |

**Environment Variables** bölməsində aşağıdakı dəyərləri təyin edin.

| Dəyişən | Dəyər |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | Saytın tam HTTPS ünvanı, məsələn `https://kitabxana.example.az` |
| `ADMIN_EMAIL` | Adminin e-poçtu |
| `ADMIN_PASSWORD` | Güclü, ən azı 12 simvolluq şifrə |
| `SESSION_SECRET` | Ən azı 32 simvolluq təsadüfi açar |
| `DB_HOST` | Hostinger-in eyni hostdakı MySQL bazası üçün `127.0.0.1` |
| `DB_PORT` | `3306` |
| `DB_USER` | hPanel-dəki tam verilənlər bazası istifadəçi adı |
| `DB_PASSWORD` | MySQL şifrəsi |
| `DB_NAME` | hPanel-dəki tam verilənlər bazası adı |

Hostinger-in verdiyi `PORT` server tərəfindən avtomatik oxunur. `APP_ORIGIN` dəyəri ilə admin panelini açdığınız domen eyni olmalıdır. Birbaşa tətbiqə çatmaq mümkün deyilsə və sorğular yalnız bir etibarlı əks proksi vasitəsilə gəlirsə, IP üzrə giriş limiti üçün `TRUST_PROXY=1` təyin oluna bilər.

İlk açılışda server MySQL cədvəllərini yaradır. Bazanın istifadəçisinə həmin bazada cədvəl yaratmaq, oxumaq və yazmaq icazəsi verin. Yayımdan sonra `/api/health`, kataloq və `/admin` ünvanlarını açın. Sınaq sənədi əlavə edib önizləmə və yükləməni yoxlayın.

- [Hostinger-də Node.js tətbiqinin yayımlanması](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/)
- [Hostinger MySQL bazasının Node.js tətbiqinə qoşulması](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/)

## Məlumat və giriş

- Kataloq və orada dərc olunan fayllar oxucular üçün açıqdır. Yükləmə əməliyyatı admin girişindən sonra mümkündür.
- Tətbiq bir fayl üçün ən çox 20 MB qəbul edir. PDF, dəstəklənən şəkillər və kiçik mətn faylları brauzerdə önizlənir. Digər fayllar endirilə bilir.
- Əvvəlki ChatGPT Site-da saxlanmış sənədlər bu layihəyə avtomatik köçürülmür. Onları əvvəlki saytdan əldə edib yeni admin paneldən yükləyin. MySQL-in ehtiyat nüsxəsi həm sənədləri, həm də kataloq məlumatlarını əhatə etməlidir.
- `.env`, şifrələr, sessiya açarı və verilənlər bazasının lokal faylı Git deposundan kənarda saxlanılır.
