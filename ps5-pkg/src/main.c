#include <stddef.h>
#include <stdint.h>
#include <orbis/libkernel.h>
#include <orbis/SystemService.h>

int main(void) {
    sceSystemServiceHideSplashScreen();

    // Launch PS5/PS4 system Web Browser to PS5SaveCloud hosted on DS220+ (Cloudflare Tunnel HTTPS)
    sceSystemServiceLaunchWebBrowser("https://pscloudsave.tungnt89.ggff.net", NULL);

    sceKernelUsleep(500000);
    sceSystemServiceLoadExec("exit", NULL);
    return 0;
}
