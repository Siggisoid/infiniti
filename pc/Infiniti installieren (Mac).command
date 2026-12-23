#!/bin/sh
# Doppelklick im Finder startet die Installation.
cd "$(dirname "$0")"
sh setup/install.sh
echo ""
read -p "Enter zum Schliessen " _
