/* Asks the Linux kernel to talk to one Bluetooth device more often.
 *
 * The Joy 2 allows anything from 7.5 to 160 ms between exchanges, and Linux settles on 160. That
 * is too slow to keep the machine supplied, so it pauses between shapes. Only a program with the
 * cap_net_admin permission may change it, so this one does that and nothing else:
 *
 *     skarix-link hci0 00:11:22:33:44:55 public
 *
 * SPDX-License-Identifier: GPL-3.0-only
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

/* Numbers from the kernel's Bluetooth management interface (mgmt.h). */
#define BLUETOOTH 31
#define HCI_PROTOCOL 1
#define NO_ADAPTER 0xffff
#define CONTROL_CHANNEL 3
#define LOAD_CONNECTION_PARAMETERS 0x0035
#define COMMAND_COMPLETE 1
#define COMMAND_STATUS 2

/* In steps of 1.25 ms: from 7.5 to 15 ms. */
#define SHORTEST 6
#define LONGEST 12
/* In steps of 10 ms: the link counts as lost after 4 seconds of silence. */
#define SILENCE 400

struct address {
  uint16_t family, adapter, channel;
};

static size_t put(uint8_t *to, size_t at, unsigned value) {
  to[at] = value & 255;
  to[at + 1] = value >> 8 & 255;
  return at + 2;
}
static unsigned get(const uint8_t *from) { return from[0] | from[1] << 8; }

int main(int count, char **args) {
  unsigned adapter, part[6];
  char end;
  if (count != 4 || sscanf(args[1], "hci%4u%c", &adapter, &end) != 1 || strlen(args[2]) != 17 ||
      sscanf(args[2], "%2x:%2x:%2x:%2x:%2x:%2x%c", &part[0], &part[1], &part[2], &part[3], &part[4],
             &part[5], &end) != 6 ||
      (strcmp(args[3], "public") && strcmp(args[3], "random"))) {
    fputs("Usage: skarix-link hci0 00:11:22:33:44:55 public|random\n", stderr);
    return 2;
  }
  uint8_t message[23];
  size_t at = 0;
  at = put(message, at, LOAD_CONNECTION_PARAMETERS);
  at = put(message, at, adapter);
  at = put(message, at, sizeof message - 6);
  at = put(message, at, 1);
  /* The kernel wants the last part of the address first. */
  for (int i = 5; i >= 0; i--) message[at++] = part[i];
  message[at++] = strcmp(args[3], "random") ? 1 : 2;
  at = put(message, at, SHORTEST);
  at = put(message, at, LONGEST);
  at = put(message, at, 0);
  at = put(message, at, SILENCE);

  int bluetooth = socket(BLUETOOTH, SOCK_RAW | SOCK_CLOEXEC, HCI_PROTOCOL);
  struct address control = {BLUETOOTH, NO_ADAPTER, CONTROL_CHANNEL};
  struct timeval wait = {2, 0};
  if (bluetooth < 0 || bind(bluetooth, (struct sockaddr *)&control, sizeof control) ||
      setsockopt(bluetooth, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof wait) ||
      write(bluetooth, message, at) < 0) {
    perror("skarix-link");
    return 1;
  }
  /* Other news can come before the answer. */
  for (int i = 0; i < 50; i++) {
    uint8_t answer[512];
    ssize_t length = read(bluetooth, answer, sizeof answer);
    if (length < 0) {
      perror("skarix-link");
      return 1;
    }
    if (length < 9 || (get(answer) != COMMAND_COMPLETE && get(answer) != COMMAND_STATUS) ||
        get(answer + 6) != LOAD_CONNECTION_PARAMETERS)
      continue;
    if (answer[8]) fprintf(stderr, "skarix-link: Bluetooth error %d\n", answer[8]);
    return answer[8] ? 1 : 0;
  }
  return 1;
}
