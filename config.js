// BrosMemos — конфиг владельца. Этот файл лежит рядом с BrosMemos.html
// и подключается сам. Править только значения в кавычках:
//
// adgramBlockId — Block ID rewarded-рекламы Adsgram (строка цифр из кабинета).
//   Как получить: adsgram.ai → регистрация паблишера → создать приложение
//   (бот + ссылка на мини-апп) → создать Rewarded-блок → скопировать Block ID.
//   Пусто = реклама выключена, кнопка честно пишет «пока не подключена».
//   В кабинете Adsgram поле Reward URL серверной проверки не требуется: награду
//   игроку выдаёт сама игра по ответу SDK после просмотра. (У блока BrosMemosBlock
//   там вписан адрес игры — это не мешает: статика S2S-запросы просто не обрабатывает.)
//   Block ID вписан 23.12.2026: BrosMemosBlock, UnitID 67494.
// pendingUrl    — адрес сервера доната: https://<твой-домен>/pending
//                 Должен совпадать с доменом твоего Render-сервиса!
//                 (сервер: папка brosmemos-server, инструкция README_DEPLOY.md)
window.BM_CONFIG = {
  adgramBlockId: '67494',
  pendingUrl: 'https://meme-app-vqbg.onrender.com/pending',
};
