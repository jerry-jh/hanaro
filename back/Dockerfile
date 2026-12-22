FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1
WORKDIR /service
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY alembic.ini ./
COPY alembic ./alembic
COPY contracts-main/abi ./contracts-main/abi
COPY contracts-main/deployments/giwa-sepolia-5bank-integration.json ./contracts-main/deployments/giwa-sepolia-5bank-integration.json

RUN useradd --create-home --uid 10001 api
USER api
EXPOSE 8000
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --workers 1"]
