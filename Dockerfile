# Build FFmpeg from source with NVENC API 12.1 support (compatible with driver 535.274.02)
# This ensures compatibility with NVENC API 12.1 instead of requiring newer API versions
FROM ubuntu:22.04

# Install Node.js 20 and required libraries
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    libgomp1 \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Install Docker CLI
RUN apt-get update && apt-get install -y --no-install-recommends \
    gnupg \
    lsb-release \
    && mkdir -p /etc/apt/keyrings \
    && (curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg || \
        curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg) \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Install build dependencies for FFmpeg
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    git \
    yasm \
    nasm \
    libx264-dev \
    libx265-dev \
    libvpx-dev \
    libmp3lame-dev \
    libopus-dev \
    libfreetype6-dev \
    libfontconfig1-dev \
    libass-dev \
    libharfbuzz-dev \
    libfribidi-dev \
    pkg-config \
    && rm -rf /var/lib/apt/lists/*

# Install NVIDIA Video Codec SDK headers compatible with NVENC API 12.1
# Driver 535.274.02 supports NVENC API 12.1
RUN mkdir -p /tmp/build && cd /tmp/build && \
    git clone --branch sdk/12.1 --depth 1 https://git.videolan.org/git/ffmpeg/nv-codec-headers.git && \
    cd nv-codec-headers && \
    make && \
    make install && \
    cd /tmp && rm -rf build

# Note: libcuda.so is provided by the NVIDIA container runtime at startup
# We don't need to install the full CUDA toolkit, just the headers for compilation

# Build FFmpeg with NVENC support using API 12.1 headers
# Using FFmpeg 6.1 which is stable and compatible
RUN mkdir -p /tmp/build && cd /tmp/build && \
    git clone --depth 1 --branch release/6.1 https://git.ffmpeg.org/ffmpeg.git && \
    cd ffmpeg && \
    ./configure \
        --enable-gpl \
        --enable-libx264 \
        --enable-libx265 \
        --enable-libvpx \
        --enable-libmp3lame \
        --enable-libopus \
        --enable-libfreetype \
        --enable-libfontconfig \
        --enable-libass \
        --enable-libharfbuzz \
        --enable-libfribidi \
        --enable-nonfree \
        --enable-ffnvcodec \
        --enable-shared \
        --prefix=/usr/local \
        --disable-debug \
        --disable-doc \
        --disable-ffplay \
    && make -j$(nproc) \
    && make install \
    && ldconfig \
    && cd /tmp && rm -rf build

# Create symlink to libcuda.so in /usr/local/lib for FFmpeg to find
# The NVIDIA runtime provides libcuda.so.1 in /usr/lib/x86_64-linux-gnu
RUN ln -sf /usr/lib/x86_64-linux-gnu/libcuda.so.1 /usr/local/lib/libcuda.so || true

WORKDIR /app
COPY package.json ./
RUN npm install --only=production

COPY src ./src
COPY public ./public

ENV PORT=3010 \
    UPLOAD_DIR=/app/uploads \
    OUTPUT_DIR=/app/outputs \
    SERVER_FOLDER_PATH="/mnt/storage/Yungu Photos and Media/Files" \
    BASE_PATH=/compressor

RUN mkdir -p /app/uploads /app/outputs /app/server_videos /app/data

# Copy entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3010
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["npm", "start"]


