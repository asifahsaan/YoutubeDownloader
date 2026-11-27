FROM node:20-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-pip ffmpeg curl ca-certificates && \
    pip3 install --no-cache-dir --break-system-packages yt-dlp yt-dlp-ejs && \
    apt-get purge -y python3-pip && \
    apt-get autoremove -y && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm install --omit=dev

COPY . .

RUN mkdir -p downloads

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server.js"]
