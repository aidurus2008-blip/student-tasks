# Студент.Задачи: приложение и сервер афиши

Папка `public/` это само приложение (PWA). Файл `server.js` раздаёт его и раз в 6 часов
обновляет афишу Бишкека с 24.kg. Нужен только Node.js 18+, ничего устанавливать не надо.

## Запуск на компьютере
    node server.js
    # открой http://localhost:3000

## Установка на телефон (как приложение)
Телефон ставит приложение только по адресу https:// (исключение: localhost).
1. Выложи папку на бесплатный хостинг с Node.js (Render, Railway, Fly.io) или запусти у себя
   и открой через туннель (например, `cloudflared tunnel --url http://localhost:3000`).
2. Android (Chrome): открой адрес, нажми «📲 Установить как приложение» на вкладке «Задачи».
3. iPhone (Safari): «Поделиться» → «На экран Домой».
Приложение появится на главном экране с иконкой, откроется без адресной строки и будет работать без интернета.

## Настоящий APK (по желанию)
Нужны Node.js и Android Studio.
    npm i -g @capacitor/cli
    mkdir apk && cd apk && npm init -y
    npm i @capacitor/core @capacitor/android
    npx cap init "Студент.Задачи" com.example.studenttasks --web-dir ../public
    npx cap add android
    npx cap sync && npx cap open android      # в Android Studio: Build → Build APK
В `public/app-config.js` впиши полный адрес своего сервера (https://.../api/events),
иначе в APK афиша будет только из встроенного списка.

## Как обновляется афиша
`config.json`: `articleUrls` и `listPages` это страницы 24.kg, `allowedHosts` ограничивает домены.
Сервер ищет на страницах ссылки «Афиша Бишкека…», разбирает заголовки вида «4-31 декабря. Название»,
отбрасывает прошедшие события и кэширует список в `data/events.json`.
Проверить: `http://localhost:3000/api/health` (какие страницы загрузились).
Если формат афиши 24.kg изменится, разбор в `parser.js` придётся подправить. Тест: `node test/parser.test.js`.

## Переменные окружения
PORT (по умолчанию 3000), REFRESH_TOKEN (включает POST /api/refresh с заголовком Authorization: Bearer ...).
