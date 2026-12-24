#!/bin/bash

export OP_ACCOUNT=my.1password.com

# For Packer and Terraform
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.gcp/eklhad-web-packer.json"

export CLOUDFLARE_API_TOKEN=$(op item get Cloudflare --format=json | jq -r '.fields[] | select(.label == "CLOUDFLARE_API_TOKEN") | .value')
