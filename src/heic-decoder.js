import {heicTo} from 'heic-to/csp';

window.decodeVaultHeic = blob => heicTo({blob, type: 'bitmap'});
