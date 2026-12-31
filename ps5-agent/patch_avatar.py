import pathlib

main_c = pathlib.Path('/build/agent/src/main.c')
src = main_c.read_text(encoding='utf-8')

marker = '    /* GET /api/users -> list users with usernames */'
avatar_handler = '''    /* GET /api/user_avatar?uid=<hex> -> serve PS5 profile avatar.png */
    if (strcmp(method, "GET") == 0 && strncmp(url, "/api/user_avatar", 16) == 0) {
        char uid_raw[32] = {0};
        const char *q = strstr(url, "uid=");
        if (q) {
            q += 4;
            int ui = 0;
            while (q[ui] && q[ui] != '&' && ui < (int)sizeof(uid_raw) - 1) {
                uid_raw[ui] = q[ui];
                ui++;
            }
            uid_raw[ui] = 0;
        }
        if (!uid_raw[0]) { http_send(sock, "400 Bad Request", "text/plain", "Missing uid", 11); return; }
        char uid_upper[32] = {0};
        for (int i = 0; uid_raw[i] && i < (int)sizeof(uid_upper) - 1; i++) {
            uid_upper[i] = (uid_raw[i] >= 'a' && uid_raw[i] <= 'z') ? (uid_raw[i] - 32) : uid_raw[i];
        }
        char av_paths[3][MAX_PATH_LEN];
        snprintf(av_paths[0], MAX_PATH_LEN, "/system_data/priv/cache/profile/0x%s/avatar.png", uid_upper);
        snprintf(av_paths[1], MAX_PATH_LEN, "/system_data/priv/cache/profile/0x%s/avatar.png", uid_raw);
        snprintf(av_paths[2], MAX_PATH_LEN, "/system_data/priv/cache/profile/%s/avatar.png", uid_raw);
        int fd = -1;
        struct stat st;
        for (int p = 0; p < 3; p++) {
            if (stat(av_paths[p], &st) == 0 && st.st_size > 0 && st.st_size < 8 * 1024 * 1024) {
                fd = open(av_paths[p], O_RDONLY);
                if (fd >= 0) break;
            }
        }
        if (fd < 0) { http_send(sock, "404 Not Found", "text/plain", "No avatar", 9); return; }
        char *buf = malloc((size_t)st.st_size);
        if (!buf) { close(fd); http_send(sock, "500 Error", "text/plain", "OOM", 3); return; }
        ssize_t n = read(fd, buf, (size_t)st.st_size);
        close(fd);
        if (n > 0) http_send(sock, "200 OK", "image/png", buf, (size_t)n);
        else http_send(sock, "404 Not Found", "text/plain", "Read fail", 9);
        free(buf);
        return;
    }

'''

assert marker in src, 'Marker not found in main.c'
main_c.write_text(src.replace(marker, avatar_handler + marker, 1), encoding='utf-8')
print('Patched /api/user_avatar into main.c')
