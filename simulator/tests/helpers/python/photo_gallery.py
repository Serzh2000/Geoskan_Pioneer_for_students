"""Mount the simulated photo gallery in the native test runner's temporary directory."""
from pathlib import Path, PurePosixPath


def mount_photo_gallery(cv2, folder):
    gallery = Path(folder) / 'photos'
    gallery.mkdir(exist_ok=True)
    read, write = cv2.imread, cv2.imwrite

    def local_name(filename):
        name = PurePosixPath(filename)
        return str(gallery / name.name) if name.parent == PurePosixPath('/mnt/media/photos') else filename

    cv2.imread = lambda filename, *args, **kwargs: read(local_name(filename), *args, **kwargs)
    cv2.imwrite = lambda filename, *args, **kwargs: write(local_name(filename), *args, **kwargs)
