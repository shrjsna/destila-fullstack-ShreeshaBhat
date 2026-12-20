FROM python:3.11-slim

WORKDIR /app/backend
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV DATA_DIR=/app/data/tables
ENV BONUS_INBOX_PATH=/app/data/bonus/value_chain_inbox.csv
ENV DB_PATH=/tmp/destila.db

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
