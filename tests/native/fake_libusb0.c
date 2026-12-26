/* Stands in for libusb0.dll. The structures copy lusb0_usb.h from libusb-win32,
   including its 512-byte paths and byte packing, so the reader's offsets are checked. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#pragma pack(push, 1)
struct usb_device_descriptor {
  uint8_t bLength, bDescriptorType; uint16_t bcdUSB; uint8_t cls, sub, proto, max;
  uint16_t idVendor, idProduct, bcdDevice; uint8_t a, b, c, n;
};
struct usb_bus;
struct usb_device {
  struct usb_device *next, *prev; char filename[512]; struct usb_bus *bus;
  struct usb_device_descriptor descriptor; void *config; void *dev;
};
struct usb_bus {
  struct usb_bus *next, *prev; char dirname[512]; struct usb_device *devices;
};
#pragma pack(pop)

static struct usb_device mouse, stick;
static struct usb_bus empty, bus;
static char echo[64];
static volatile int pending;

void usb_init(void) {}
int usb_find_busses(void) { return 2; }
int usb_find_devices(void) {
  mouse.descriptor.idVendor = 0x046d; mouse.next = &stick;
  stick.descriptor.idVendor = 0x0fcf; stick.descriptor.idProduct = 0x1009;
  empty.next = &bus; bus.devices = &mouse;
  return 2;
}
struct usb_bus *usb_get_busses(void) { return &empty; }
void *usb_open(struct usb_device *d) { return d == &stick ? &stick : NULL; }
int usb_set_configuration(void *h, int c) { return h == &stick && c == 1 ? 0 : -1; }
int usb_claim_interface(void *h, int i) { return h == &stick && i == 0 ? 0 : -1; }
int usb_release_interface(void *h, int i) { return 0; }
int usb_bulk_write(void *h, int ep, char *b, int n, int t) {
  if (ep != 0x01) return -22;
  memcpy(echo, b, n); pending = n; return n;
}
int usb_bulk_read(void *h, int ep, char *b, int n, int t) {
  if (ep != 0x81) return -22;
  for (int i = 0; i < t && !pending; i++) usleep(1000);
  if (!pending) return -116;
  int got = pending; memcpy(b, echo, got); pending = 0; return got;
}
int usb_close(void *h) { return 0; }
char *usb_strerror(void) { return "fake error"; }
