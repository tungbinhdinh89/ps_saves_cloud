FROM ubuntu:24.04 AS sdk-builder

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    ca-certificates curl git make xxd unzip python3 \
    clang-18 llvm-18 lld-18 && \
    rm -rf /var/lib/apt/lists/*

# Build ps5-payload-sdk
RUN git clone https://github.com/ps5-payload-dev/sdk.git /tmp/ps5-sdk-src && \
    git -C /tmp/ps5-sdk-src checkout --detach ca939c8d983adfce23df9d58d803695452424e3b && \
    make -C /tmp/ps5-sdk-src DESTDIR=/opt/ps5-payload-sdk install && \
    rm -rf /tmp/ps5-sdk-src

# Build PS5SaveCloud Agent ELF (listening on port 8089, branded as PS5SaveCloud, with /api/user_avatar & PS5 TV UI)
WORKDIR /build
COPY patch_avatar.py /build/patch_avatar.py
COPY ui/index.html /build/ps5_tv_ui.html
RUN git clone --depth 1 --recurse-submodules https://github.com/earthonion/garlic-savemgr.git /build/agent && \
    python3 /build/patch_avatar.py && \
    cp /build/ps5_tv_ui.html /build/agent/src/ui.html && \
    xxd -i -n src_ui_html /build/agent/src/ui.html > /build/agent/src/ui.h && \
    sed -i 's/#define PORT[[:space:]]*8082/#define PORT            8089/' /build/agent/src/main.c && \
    sed -i 's/port 8082/port 8089/g' /build/agent/src/main.c && \
    sed -i 's/Garlic SaveMgr/PS5SaveCloud Agent/g; s/GarlicSaveMgr/PS5SaveCloud/g; s/GARLICSAVEMGR/PS5SAVECLOUD/g; s/Kill GarlicMgr/Kill Agent/g' /build/agent/src/main.c && \
    make -C /build/agent PS5_PAYLOAD_SDK=/opt/ps5-payload-sdk && \
    mkdir -p /out && \
    cp /build/agent/garlic-savemgr.elf /out/ps5savecloud-agent.elf

FROM scratch AS export
COPY --from=sdk-builder /out/ps5savecloud-agent.elf /ps5savecloud-agent.elf
