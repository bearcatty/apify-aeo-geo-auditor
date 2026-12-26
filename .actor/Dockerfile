FROM apify/actor-node:20

COPY package.json ./

RUN npm --quiet set progress=false \
    && npm install --omit=dev --no-audit --no-fund \
    && node -e "import('apify').then(() => console.log('APIFY_SDK_VERIFIED'))"

COPY . ./

CMD ["node", "src/main.js"]
