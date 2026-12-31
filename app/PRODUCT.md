# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Colleagues on one office network, on their own phones and laptops. They open a
link, join a room and send quick messages and files. Confirmed by the owner.

## Product Purpose

Self-hosted browser chat for a trusted LAN: direct messages, small groups,
consent-based file transfer, history kept only on the device, and 24-hour photo
statuses. Success is that a colleague gets into a room and sends something
without help.

## Positioning

No cloud at runtime. The signaling server never carries message or file
contents; they go directly between devices.

## Operating Context

Phone and desktop browsers on the same Wi-Fi or wired network, served over
HTTPS with a self-signed certificate that each device installs once. Rooms are
held in server memory and disappear when empty or when the server restarts.

## Capabilities and Constraints

- Rooms and groups take any number of people up to the server's own ceiling, which is never shown. A group has no host: every member sends to every other member, and carries on when anyone is away.
- Files up to 25 MiB; the receiver must accept.
- The server sends a strict Content Security Policy that must not be loosened.
- Everything is served from the one origin: no CDN fonts, scripts or images.

## Brand Commitments

- Name: LAN Chat.
- A coloured sidebar and primary action from the palette each person picks
  (Iris by default), with surfaces lightly tinted to match, in light and dark.
- Red, orange and green keep their meaning: errors, warnings, success, system
  messages and whether a person is online (green) or offline (orange).
  Photos, emoji, stickers and shared files keep their own colours.

## Product Principles

- Say plainly what happened and what the person can do next.
- Never receive anything without consent.
- Load fast on a phone on office Wi-Fi.
