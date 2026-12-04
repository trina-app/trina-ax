B=http://127.0.0.1:47820
H=(-H 'content-type: application/json' -H 'x-mycel-csrf: 1')
PW=$(sudo awk '$1=="qa-member2"{print $2}' /root/qa-accounts.txt)
T=$(curl -s "${H[@]}" -X POST $B/api/auth/login --data "$(jq -n --arg p "$PW" '{username:"qa-member2",password:$p,tokenMode:"bearer"}')" | jq -r .token)
curl -s -w '\n%{http_code}\n' "${H[@]}" -H "authorization: Bearer $T" -X POST $B/api/rooms/01a1e40f-147e-7721-bb30-427caf839e2f/messages --data '{"body":"QA push text probe one 푸시 확인"}' | cut -c1-400
