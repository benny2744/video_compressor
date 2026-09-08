#!/bin/bash
set -e

# Ensure libcuda.so symlink exists for FFmpeg NVENC
# The NVIDIA runtime provides libcuda.so.1 in /usr/lib/x86_64-linux-gnu
mkdir -p /usr/local/lib
if [ ! -e /usr/local/lib/libcuda.so ] && [ -e /usr/lib/x86_64-linux-gnu/libcuda.so.1 ]; then
    ln -sf /usr/lib/x86_64-linux-gnu/libcuda.so.1 /usr/local/lib/libcuda.so
    echo "Created libcuda.so symlink for NVENC"
fi

# Update ldconfig cache
ldconfig

# Execute the main command
exec "$@"






