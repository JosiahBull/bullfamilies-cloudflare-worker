# Oak Connect

A Cloudflare Worker returns the same private-network connection page for every public hostname on the wildcard route. Only the visitor’s browser checks the corresponding private address. The Worker has no credentials, app list or upstream fetch.
