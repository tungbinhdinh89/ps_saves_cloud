# Hướng dẫn cài PS5SaveCloud chạy 24/7 trên Synology NAS (DS220+)

Khi chạy **PS5SaveCloud** trên Synology NAS bằng Docker, bạn có thể **tắt máy Windows hoàn toàn** mà tính năng **Auto-Sync** vẫn tự động quét PS5 và backup save mới lên NAS / Google Drive / OneDrive 24/7.

## Cách 1: Chạy nhanh qua SSH (1 lệnh)
1. Bật SSH trên Synology DSM: **Control Panel → Terminal & SNMP → Enable SSH service**.
2. SSH vào NAS (`ssh tungbinhdinh89@192.168.1.200`) và chạy:
   ```bash
   cd /volume1/docker
   git clone https://github.com/tungbinhdinh89/ps_saves_cloud.git
   cd ps_saves_cloud
   sudo docker compose up -d --build
   ```
4. Mở trình duyệt trên điện thoại, PC, hoặc trình duyệt ngay trên PS5 tại:
   ```text
   http://192.168.1.200:3001
   ```
5. Vào **Settings → Auto-Sync** bật **Auto-Sync**, chọn Store mặc định (**NAS** / **Google Drive** / **OneDrive**).

## Cách 2: Mở trực tiếp trên PS5 (không cần PC lẫn NAS)
1. Chép file `ps5savecloud-agent.elf` vào PS5 (`/data/etaHEN/payloads/`) và chạy payload trên PS5.
2. Mở trình duyệt Web trên PS5 (hoặc bất kỳ điện thoại/máy tính nào trong mạng LAN) vào:
   - Trên chính PS5: `http://127.0.0.1:8089`
   - Từ điện thoại/PC: `http://<IP-PS5>:8089`
