FROM node:lts-alpine
WORKDIR /app
RUN npm install -g yarn
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile
COPY . .
CMD ["node", "--watch", "src/index.js"]
