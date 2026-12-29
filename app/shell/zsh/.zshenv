# zsh reads this because OwlShell points ZDOTDIR here. It puts ZDOTDIR back
# at once, so everything after this file is the user's own. See ../bashrc for
# what the hooks are for.
if (( ${+OWL_ZDOTDIR} )); then export ZDOTDIR=$OWL_ZDOTDIR; else unset ZDOTDIR; fi
typeset -g __owl_mark=$OWL_SHELL_MARK
unset OWL_SHELL_MARK OWL_ZDOTDIR

if [[ -o interactive ]]; then
  __owl_precmd() { printf '\e]133;D;%s;owl=%s\a' $? $__owl_mark }
  __owl_preexec() { printf '\e]133;C;owl=%s\a' $__owl_mark }
  typeset -ga precmd_functions preexec_functions
  precmd_functions=(__owl_precmd $precmd_functions)
  preexec_functions=(__owl_preexec $preexec_functions)
fi

[[ -r ${ZDOTDIR:-$HOME}/.zshenv ]] && source ${ZDOTDIR:-$HOME}/.zshenv
