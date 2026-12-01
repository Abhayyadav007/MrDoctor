FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r requirements.txt

COPY . .
RUN mkdir -p /app/media
RUN python manage.py collectstatic --noinput

EXPOSE 10000

CMD ["sh", "-c", "python manage.py migrate && if [ -n \"$SUPERADMIN_PASSWORD\" ]; then python manage.py create_superadmin --password \"$SUPERADMIN_PASSWORD\"; fi && daphne -b 0.0.0.0 -p ${PORT:-10000} config.asgi:application"]
