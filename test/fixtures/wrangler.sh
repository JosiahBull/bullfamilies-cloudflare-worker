#!/bin/sh
set -eu
worker=bullfamilies-cloudflare-worker

case "$1 $2" in
  'deployments status')
    [ "$3 $4 $5" = "--json --name $worker" ] || exit 2
    active=$(/bin/cat active)
    if [ "$SCENARIO" = split ]; then
      echo "{\"versions\":[{\"version_id\":\"$active\",\"percentage\":50},{\"version_id\":\"$OTHER\",\"percentage\":50}]}"
    else
      echo "{\"versions\":[{\"version_id\":\"$active\",\"percentage\":100}]}"
    fi
    ;;
  'versions upload')
    case "$SCENARIO" in
      wrong-worker) worker=unrelated ;;
      malformed) NEXT=invalid ;;
      missing) echo '{}' > "$WRANGLER_OUTPUT_FILE_PATH"; exit 0 ;;
      during-upload) echo "$OTHER" > active ;;
      upload-error) exit 1 ;;
    esac
    record="{\"type\":\"version-upload\",\"worker_name\":\"$worker\",\"version_id\":\"$NEXT\"}"
    echo "$record" > "$WRANGLER_OUTPUT_FILE_PATH"
    if [ "$SCENARIO" = ambiguous ]; then echo "$record" >> "$WRANGLER_OUTPUT_FILE_PATH"; fi
    ;;
  'versions deploy')
    [ "$4 $5" = "--name $worker" ] && [ "$8" = --yes ] || exit 2
    version=${3%@100%}
    [ "$version" != "$3" ] || exit 2
    echo "$version" >> deployments
    if [ "$SCENARIO" != rollback-ignored ] || [ "$version" = "$NEXT" ]; then
      echo "$version" > active
    fi
    ;;
  *) exit 2 ;;
esac
