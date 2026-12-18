<script lang="ts">
  // How to remove the browser's "Not secure" warning: install the server's certificate once on each device.
  // What is downloaded is the public certificate only, never the key; the server hands it out at /lanchat.crt.
  import Icon from "./Icon.svelte";
</script>

<details class="group mx-auto mt-4 w-full" data-certificate-help>
  <summary
    class="flex list-none items-center justify-center gap-1.5 text-xs font-medium text-ink-dim hover:text-ink [&::-webkit-details-marker]:hidden"
  >
    <Icon name="shield" size={14} /> Browser says “Not secure”? Install the certificate
  </summary>
  <div class="card mt-3 space-y-3 bg-surface-1 p-4 text-sm">
    <p class="text-ink-dim">
      This server makes its own certificate, so a browser warns until the device trusts it. Install it once on each
      device and the warning goes away. Do this only for a server you trust.
    </p>
    <a class="btn btn-secondary btn-sm w-full" href="/lanchat.crt" download="lanchat.crt">
      <Icon name="download" size={16} /> Download the certificate
    </a>
    <ul class="space-y-2 text-ink-dim">
      <li>
        <span class="font-medium text-ink">Mac:</span> open the file and add it to the login keychain. In Keychain Access, double-click
        “LAN Chat local authority”, open Trust, and set Secure Sockets Layer (SSL) to Always Trust.
      </li>
      <li>
        <span class="font-medium text-ink">Windows:</span> open the file, choose Install Certificate, Current User, then “Place all
        certificates in the following store” and pick Trusted Root Certification Authorities. Finish, then Yes.
      </li>
      <li>
        <span class="font-medium text-ink">iPhone / iPad:</span> allow the download, then Settings → Profile Downloaded → Install. After
        that, Settings → General → About → Certificate Trust Settings, and turn on LAN Chat local authority.
      </li>
      <li>
        <span class="font-medium text-ink">Android:</span> Settings, search for “CA certificate”, choose Install anyway, and pick
        lanchat.crt from Downloads.
      </li>
      <li>
        <span class="font-medium text-ink">Firefox:</span> it keeps its own list: Settings → Privacy &amp; Security → View Certificates →
        Authorities → Import.
      </li>
    </ul>
    <p class="text-xs text-ink-faint">Then restart the browser and open this page again.</p>
  </div>
</details>
