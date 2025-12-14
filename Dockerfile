FROM node:18-slim

# Install Java (required for Tabula)
RUN apt-get update && apt-get install -y openjdk-17-jre

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN mkdir -p uploads

EXPOSE 3000

CMD ["node", "index.js"]
