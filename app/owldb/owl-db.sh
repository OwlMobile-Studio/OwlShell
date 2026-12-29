#!/bin/sh
# What an agent starts to reach the query it is beside. Electron doubles as
# Node, so this needs nothing installed.
exec env ELECTRON_RUN_AS_NODE=1 "$OWL_DB_NODE" "$OWL_DB_JS"
