#!/bin/sh
# What ssh runs to ask a question. Electron doubles as Node, so this needs
# nothing installed. exec keeps our parent the ssh that is asking.
exec env ELECTRON_RUN_AS_NODE=1 "$OWL_ASKPASS_NODE" "$OWL_ASKPASS_JS" "$@"
