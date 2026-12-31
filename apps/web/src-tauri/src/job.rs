//! Processes that end with the app, together with the ones they start.

use std::{
    io,
    process::{Child, Command},
};

#[cfg(windows)]
mod system {
    use super::*;
    use std::os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    };
    use windows_sys::Win32::System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::CREATE_NO_WINDOW,
    };

    /// Windows ends the processes when the last handle closes.
    pub struct Job(#[allow(dead_code)] OwnedHandle);

    pub fn prepare(command: &mut Command) {
        command.creation_flags(CREATE_NO_WINDOW);
    }

    impl Job {
        pub fn new(child: &Child) -> io::Result<Self> {
            // SAFETY: plain calls with a handle that is owned from here on, and
            // a zeroed struct of integers whose size is passed along
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(io::Error::last_os_error());
                }
                let job = OwnedHandle::from_raw_handle(handle);
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let is_ready = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of_val(&limits) as u32,
                ) != 0
                    && AssignProcessToJobObject(handle, child.as_raw_handle()) != 0;
                if !is_ready {
                    return Err(io::Error::last_os_error());
                }
                Ok(Self(job))
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod system {
    use super::*;
    use std::os::unix::process::CommandExt;

    /// The id of a process group with only the child and what it starts.
    pub struct Job(libc::pid_t);

    pub fn prepare(command: &mut Command) {
        command.process_group(0);
        // SAFETY: prctl only sets a flag and is safe to call after a fork
        unsafe {
            command.pre_exec(|| {
                // yt-dlp passes this signal on to the process it starts
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }

    impl Job {
        pub fn new(child: &Child) -> io::Result<Self> {
            Ok(Self(child.id() as libc::pid_t))
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: a plain call. It fails harmlessly if all have ended
            unsafe { libc::kill(-self.0, libc::SIGKILL) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::os::unix::process::ExitStatusExt;

        #[test]
        fn dropping_the_job_ends_the_processes() {
            let mut command = Command::new("sh");
            command.args(["-c", "sleep 60 & wait"]);
            prepare(&mut command);
            let mut child = command.spawn().unwrap();
            let group = child.id() as libc::pid_t;
            drop(Job::new(&child).unwrap());
            assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGKILL));
            std::thread::sleep(std::time::Duration::from_millis(300));
            // SAFETY: signal 0 only asks whether the group exists
            assert_eq!(unsafe { libc::kill(-group, 0) }, -1);
        }
    }
}

pub use system::{prepare, Job};
