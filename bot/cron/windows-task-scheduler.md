# Bot Pemantau Hauling Pit-Jetty — Windows Task Scheduler
# Jalankan bot tiap 1 menit, tanpa jendela hitam yang mengganggu.
#
# Cara A — sekali perintah (PowerShell sebagai Administrator):
#   1. Sesuaikan path di cron\run-bot.bat (lokasi folder bot di komputer ini).
#   2. Jalankan di PowerShell (Administrator):
#        schtasks /create /tn "Bot Pemantau Hauling" ^
#          /tr "C:\monitoring-hauling-deploy\bot\cron\run-bot.bat" ^
#          /sc minute /mo 1 /f
#   3. Cek: schtasks /query /tn "Bot Pemantau Hauling"
#      Hapus: schtasks /delete /tn "Bot Pemantau Hauling" /f
#
# Cara B — lewat GUI:
#   1. Buka Task Scheduler > Create Task (bukan Basic Task).
#   2. General: nama "Bot Pemantau Hauling", centang "Run whether user is
#      logged on or not" + "Run with highest privileges".
#   3. Triggers > New: Daily, Repeat task every 1 minute, for a duration of
#      Indefinitely. Centang Enabled.
#   4. Actions > New: Start a program >
#      Program: C:\monitoring-hauling-deploy\bot\cron\run-bot.bat
#      Start in: C:\monitoring-hauling-deploy\bot
#   5. Settings: centang "If the task fails, restart every 1 minute",
#      "Stop the task if it runs longer than 5 minutes".
#
# Catatan:
# - Komputer harus tetap menyala. Bila laptop tidur (sleep), bot berhenti.
#   Atur Power Options: Sleep = Never (saat colok listrik).
# - Log bot ada di bot\bot.log. Pesan keluar ada di bot\outbox\.
# - Bila memakai FreeLLMAPI sebagai otak AI, server FreeLLMAPI juga harus
#   jalan di komputer ini (atau AI dimatikan — bot tetap jalan pakai template).
