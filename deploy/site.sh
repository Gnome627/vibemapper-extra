#!/bin/bash
set -euo pipefail
domain=mapper-extra.gnome627.fun
site=/etc/nginx/sites-available/$domain
link=/etc/nginx/sites-enabled/$domain
web=/var/www/$domain
cert=/etc/letsencrypt/live/$domain
[[ $EUID == 0 ]] || { echo "Run with sudo"; exit 1; }
command -v certbot nginx curl
curl -fsS http://127.0.0.1:8766/ -o /dev/null
if [[ -e $site ]] && ! grep -qx '# VibeMapper Extra' "$site"; then exit 2; fi
if [[ -L $link && $(readlink "$link") != "$site" ]]; then exit 2; fi
mkdir -p "$web"
configure() {
  {
    echo '# VibeMapper Extra'
    echo "server { listen 80; server_name $domain;"
    echo "location ^~ /.well-known/acme-challenge/ { root $web; }"
    echo "location / { return 301 https://$domain\$request_uri; } }"
    if [[ -s "$cert/fullchain.pem" ]]; then
      echo "server { listen 443 ssl; server_name $domain;"
      echo "ssl_certificate $cert/fullchain.pem; ssl_certificate_key $cert/privkey.pem;"
      echo 'include /etc/letsencrypt/options-ssl-nginx.conf;'
      echo 'location / { proxy_pass http://127.0.0.1:8766; proxy_set_header Host $host; add_header Cache-Control "no-cache"; } }'
    fi
  } > "$site"
  [[ -L $link ]] || ln -s "$site" "$link"
  nginx -t
  systemctl reload nginx
}
configure
certbot certonly --webroot -w "$web" --cert-name "$domain" -d "$domain" --keep-until-expiring --non-interactive --agree-tos --deploy-hook "nginx -t && systemctl reload nginx"
configure
curl --resolve "$domain:443:127.0.0.1" -fsS "https://$domain/" | grep '<title>'
