# Stage 1: Get ffmpeg with NVENC support
FROM jrottenberg/ffmpeg:6.1-nvidia AS ffmpeg-stage

# Stage 2: Build final image (use Ubuntu 22.04 to match ffmpeg image)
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

# Copy ffmpeg and ffprobe from ffmpeg image
COPY --from=ffmpeg-stage /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg-stage /usr/local/bin/ffprobe /usr/local/bin/ffprobe
COPY --from=ffmpeg-stage /usr/local/lib/ /usr/local/lib/

# Copy NVIDIA CUDA libraries
RUN mkdir -p /usr/local/cuda/lib64 /usr/lib/x86_64-linux-gnu
COPY --from=ffmpeg-stage /usr/local/cuda-12.3/targets/x86_64-linux/lib/ /usr/local/cuda/lib64/

# Copy SSL libraries (libssl.so.3, libcrypto.so.3)
COPY --from=ffmpeg-stage /usr/lib/x86_64-linux-gnu/libssl.so.3* /usr/lib/x86_64-linux-gnu/
COPY --from=ffmpeg-stage /usr/lib/x86_64-linux-gnu/libcrypto.so.3* /usr/lib/x86_64-linux-gnu/

WORKDIR /app
COPY package.json ./
RUN npm install --only=production

COPY src ./src
COPY public ./public

ENV PORT=3010 \
    UPLOAD_DIR=/app/uploads \
    OUTPUT_DIR=/app/outputs \
    SERVER_FOLDER_PATH="/mnt/storage/Yungu Photos and Media/Files" \
    BASE_PATH=/compressor \
    LD_LIBRARY_PATH=/usr/local/cuda/lib64:/usr/local/lib

RUN mkdir -p /app/uploads /app/outputs /app/server_videos /app/data

EXPOSE 3010
CMD ["npm", "start"]


