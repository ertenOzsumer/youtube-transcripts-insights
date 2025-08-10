# worker/cloudrun/Dockerfile
FROM node:20-bullseye

RUN apt-get update && apt-get install -y python3 python3-pip ffmpeg && \ 
    pip3 install yt-dlp && \ 
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY server.js ./

EXPOSE 8080
CMD ["node", "server.js"]
