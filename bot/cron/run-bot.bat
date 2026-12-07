@echo off
REM Bot Pemantau Hauling Pit-Jetty — jalankan sekali (dipanggil Task Scheduler tiap menit).
REM Sesuaikan dua baris di bawah dengan lokasi repo di komputer ini.
cd /d C:\monitoring-hauling-deploy\bot
python bot.py >> bot.log 2>&1
